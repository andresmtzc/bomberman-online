'use strict';

const path = require('node:path');
const { randomInt } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { mkdir, rename, writeFile } = require('node:fs/promises');

const profileId = /^[a-f0-9]{32}$/;
const winPoints = 10;
const lossPoints = -5;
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

function createProfiles(file) {
  const records = new Map();
  let pending = Promise.resolve();
  if (file) {
    try {
      for (const [id, entry] of Object.entries(JSON.parse(readFileSync(file, 'utf8')))) {
        if (profileId.test(id) && Number.isSafeInteger(entry?.score)) {
          records.set(id, { id, name: playerName(entry.name), score: Math.max(0, entry.score) });
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  function save(changed) {
    for (const profile of changed) if (profile.id) records.set(profile.id, profile);
    if (!file || !changed.some(profile => profile.id)) return;
    const content = JSON.stringify(Object.fromEntries([...records].filter(([, profile]) => profile.name || profile.score)));
    pending = pending.then(async () => {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file + '.tmp', content, { mode: 0o600 });
      await rename(file + '.tmp', file);
    }).catch(error => console.error('Could not save Normal Zone scores:', error.message));
  }

  function open(id, name, takenNames = []) {
    if (!profileId.test(id || '')) id = null;
    const existing = id && records.get(id);
    if (existing?.name) return existing;
    const record = existing || { id, name: '', score: 0 };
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

  function award(participants, world) {
    if (world.result !== 'winner') return;
    for (const { id, team, profile } of participants) {
      const winner = world.teamMode ? team === world.winnerTeam : id === world.winner;
      const points = winner ? winPoints : lossPoints;
      profile.score = Math.max(0, profile.score + points);
    }
    save(participants.map(participant => participant.profile));
  }

  return { open, renamePlayer, award, flush: () => pending };
}

module.exports = { createProfiles, profileId };
