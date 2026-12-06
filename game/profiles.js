'use strict';

const path = require('node:path');
const { randomInt } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { mkdir, rename, writeFile } = require('node:fs/promises');

const profileId = /^[a-f0-9]{32}$/;
const survivalWindow = 10;
// 120 divides evenly into wins and half-credit ties against one to five opponents.
const fullRound = 120;
const architectNames = [
  'tadao', 'zaha', 'gehry', 'rem', 'aalto', 'mies', 'kahn', 'eames',
  'gaudi', 'lina', 'siza', 'scarpa', 'breuer', 'kengo', 'kazuyo', 'sou',
  'shigeru', 'wright', 'niemeyer', 'corbu',
];

function playerName(value) {
  if (typeof value !== 'string') return '';
  const visible = value.normalize('NFC').replace(/[^\p{L}\p{N}\p{M} _-]/gu, '').replace(/ +/g, ' ').trim();
  return [...visible].slice(0, 10).join('');
}

function survivalAverage(profile) {
  if (profile.survivalRounds.length < survivalWindow) return null;
  return Math.floor(100 * profile.survivalRounds.reduce((sum, round) => sum + round, 0) / (survivalWindow * fullRound));
}

function createProfiles(file) {
  const records = new Map();
  let pending = Promise.resolve();
  let legacy = false;
  if (file) {
    try {
      for (const [id, entry] of Object.entries(JSON.parse(readFileSync(file, 'utf8')))) {
        if (profileId.test(id) && entry && typeof entry === 'object') {
          legacy ||= Object.hasOwn(entry, 'score');
          const survivalRounds = Array.isArray(entry.survivalRounds) ? entry.survivalRounds
            .filter(round => Number.isInteger(round) && round >= 0 && round <= fullRound).slice(-survivalWindow) : [];
          records.set(id, { id, name: playerName(entry.name), survivalRounds, fullCaps: entry.fullCaps === true });
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  function save(changed) {
    for (const profile of changed) if (profile.id) records.set(profile.id, profile);
    if (!file || !changed.some(profile => profile.id)) return;
    const content = JSON.stringify(Object.fromEntries([...records].filter(([, profile]) => profile.name || profile.survivalRounds.length)));
    pending = pending.then(async () => {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file + '.tmp', content, { mode: 0o600 });
      await rename(file + '.tmp', file);
    }).catch(error => console.error('Could not save Normal Zone profiles:', error.message));
  }

  function open(id, name, takenNames = []) {
    if (!profileId.test(id || '')) id = null;
    const existing = id && records.get(id);
    if (existing?.name) return existing;
    const record = existing || { id, name: '', survivalRounds: [], fullCaps: false };
    record.name = playerName(name);
    if (!record.name) {
      const taken = new Set(takenNames.map(value => value.toLowerCase()));
      const available = architectNames.filter(candidate => !taken.has(candidate));
      const pool = available.length ? available : architectNames;
      record.name = pool[randomInt(pool.length)];
    }
    save([record]);
    return record;
  }

  function renamePlayer(record, name) {
    const next = playerName(name);
    if (!next || next === record.name) return false;
    record.name = next;
    save([record]);
    return true;
  }

  function recordRound(participants, finishFor) {
    const results = participants.map(player => ({ ...player, ...finishFor(player.id) }));
    const changed = [];
    for (const player of results) {
      if (player.forfeited) continue;
      const opponents = results.filter(other => other.id !== player.id && (player.team == null || other.team !== player.team));
      if (!opponents.some(other => !other.forfeited)) continue;
      const credits = opponents.reduce((total, other) => total + (player.at > other.at ? 2 : player.at === other.at ? 1 : 0), 0);
      const { profile } = player;
      profile.survivalRounds.push(credits * (fullRound / 2) / opponents.length);
      if (profile.survivalRounds.length > survivalWindow) profile.survivalRounds.shift();
      profile.fullCaps ||= survivalAverage(profile) >= 50;
      changed.push(profile);
    }
    save(changed);
  }

  if (legacy) save([...records.values()]);
  return { open, renamePlayer, recordRound, flush: () => pending };
}

module.exports = { createProfiles, profileId, survivalAverage };
