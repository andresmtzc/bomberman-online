'use strict';

const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const { appendFile, mkdir, rename, rm, writeFile } = require('node:fs/promises');

const sessionIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const shareKeyPattern = /^[a-f0-9]{48}$/;
const archiveNamePattern = /^[\dTZ-]+-[a-f0-9]{12}\.json\.gz$/;
const cookieName = 'normal-zone-history';

function browserCookie(req) {
  return /(?:^|;\s*)normal-zone-history=([a-f0-9]{48})(?:;|$)/.exec(req?.headers?.cookie || '')?.[1];
}

function ownerFor(req) {
  const key = browserCookie(req);
  return key ? createHash('sha256').update(key).digest('hex') : null;
}

function createRecapHistory(directory) {
  const index = new Map();
  const sharedKeys = new Map();
  const played = new Set();
  const manifests = directory && path.join(directory, 'sessions');
  const playedFile = directory && path.join(directory, 'played-browsers.txt');
  let pending = Promise.resolve();
  if (manifests) {
    try {
      for (const entry of readFileSync(playedFile, 'utf8').split('\n')) if (/^[a-f0-9]{64}$/.test(entry)) played.add(entry);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    let files = [];
    try { files = readdirSync(manifests); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const name of files) {
      const id = path.basename(name, '.json');
      if (name !== id + '.json' || !sessionIdPattern.test(id)) continue;
      try {
        const entry = JSON.parse(readFileSync(path.join(manifests, name), 'utf8'));
        if (entry.id === id && Array.isArray(entry.owners) && Array.isArray(entry.standings) && Array.isArray(entry.clips)) {
          index.set(id, entry);
          for (const share of entry.shares || []) if (shareKeyPattern.test(share.key)) sharedKeys.set(share.key, { id, share });
        }
      } catch (error) { console.error('Could not read a saved session recap:', error.message); }
    }
  }

  function enableBrowser(req, res, secure) {
    if (!manifests) return;
    const key = browserCookie(req) || randomBytes(24).toString('hex');
    res.setHeader('Set-Cookie', `${cookieName}=${key}; Path=/; Max-Age=34560000; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`);
  }

  function save(snapshot) {
    if (!manifests || !sessionIdPattern.test(snapshot.id || '') || !snapshot.owners.length) return;
    pending = pending.then(async () => {
      const clips = [];
      for (const { ready, ...clip } of snapshot.clips) {
        const archived = await ready;
        if (!archived || path.dirname(archived) !== directory || !archiveNamePattern.test(path.basename(archived))) continue;
        clips.push({ ...clip, file: path.basename(archived) });
      }
      await writeEntry({ ...snapshot, clips, shares: index.get(snapshot.id)?.shares });
    }).catch(error => console.error('Could not save a session recap:', error.message));
  }

  async function writeEntry(entry) {
    const file = path.join(manifests, entry.id + '.json');
    try {
      await mkdir(manifests, { recursive: true, mode: 0o700 });
      await writeFile(file + '.tmp', JSON.stringify(entry), { mode: 0o600 });
      await rename(file + '.tmp', file);
      index.set(entry.id, entry);
    } catch (error) {
      await rm(file + '.tmp', { force: true }).catch(() => {});
      throw error;
    }
  }

  function list(owner) {
    if (!owner) return [];
    return [...index.values()].filter(entry => entry.owners.includes(owner))
      .sort((a, b) => b.completedAt.localeCompare(a.completedAt))
      .map(({ id, completedAt, standings, clips }) => ({ id, completedAt, playerCount: standings.length, clipCount: clips.length }));
  }

  function lookup(owner, id) {
    const entry = index.get(id);
    if (owner && entry?.owners.includes(owner)) return entry;
  }

  function createShare(owner, id) {
    const write = pending.then(async () => {
      const entry = lookup(owner, id);
      if (!entry?.clips.length) return null;
      const existing = entry.shares?.find(share => share.completedAt === entry.completedAt);
      if (existing) return existing.key;
      const share = { key: randomBytes(24).toString('hex'), completedAt: entry.completedAt,
        standings: entry.standings, clipCount: entry.clips.length };
      await writeEntry({ ...entry, shares: [...(entry.shares || []), share] });
      sharedKeys.set(share.key, { id, share });
      return share.key;
    }).catch(error => {
      console.error('Could not create a replay share link:', error.message);
      return null;
    });
    pending = write;
    return write;
  }

  function shared(key) {
    const match = sharedKeys.get(key);
    if (match) return { standings: match.share.standings, clips: index.get(match.id).clips.slice(0, match.share.clipCount) };
  }

  function replayFile(clip) {
    if (clip && archiveNamePattern.test(clip.file)) return path.join(directory, clip.file);
  }

  function notePlay(owner) {
    if (!playedFile || !owner || played.has(owner)) return null;
    played.add(owner);
    pending = pending.then(async () => {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await appendFile(playedFile, owner + '\n', { mode: 0o600 });
    }).catch(error => console.error('Could not save a browser play count:', error.message));
    return played.size;
  }

  return { enableBrowser, save, list, lookup, replayFile, createShare, shared, notePlay,
    playedCount: () => played.size, flush: () => pending };
}

module.exports = { createRecapHistory, ownerFor, sessionIdPattern };
