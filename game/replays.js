'use strict';

const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { mkdir, rename, rm, writeFile } = require('node:fs/promises');
const { promisify } = require('node:util');
const { gzip } = require('node:zlib');
const stages = require('../public/assets/stages.json');
const { applyDelta } = require('../public/replay-timeline');

const compress = promisify(gzip);
const replayWindowMs = 8_000;
const heartLossLeadMs = 2_000;
const heartLossTailMs = 2_000;
const maxFrames = 1_024;

function heartLossWindow(recording, startsAtMs, endsAtMs) {
  let checkpoint = recording.checkpoint;
  const frames = [];
  for (const frame of recording.frames) {
    if (frame.atMs <= startsAtMs) {
      checkpoint = { atMs: frame.atMs, world: applyDelta(checkpoint.world, frame) };
    } else if (frame.atMs <= endsAtMs) {
      frames.push(frame);
    }
  }
  return { startsAtMs, endsAtMs, checkpoint, frames };
}

function captureHeartLosses(recording, world, frame) {
  const active = recording.highlights.at(-1);
  if (frame && active && frame.atMs <= active.endsAtMs) active.frames.push(frame);
  for (const event of world.events || []) {
    if (event.id <= recording.lastEventId) continue;
    recording.lastEventId = event.id;
    const lostLastHeart = event.type === 'ko' && world.players.some(player =>
      player.id === event.playerId && player.knockout === 'blast');
    if (event.type !== 'hurt' && !lostLastHeart) continue;

    const hitAt = Math.round(event.time * 1000);
    const startsAtMs = Math.max(recording.checkpoint.atMs, hitAt - heartLossLeadMs);
    const endsAtMs = hitAt + heartLossTailMs;
    const previous = recording.highlights.at(-1);
    if (previous && startsAtMs <= previous.endsAtMs) {
      // The rolling window still has the gap when a new hit extends a highlight.
      previous.frames.push(...recording.frames.filter(frame => frame.atMs > previous.endsAtMs && frame.atMs <= endsAtMs));
      previous.endsAtMs = endsAtMs;
    } else {
      recording.highlights.push(heartLossWindow(recording, startsAtMs, endsAtMs));
    }
  }
}

function createReplayArchive(directory, celebrationMs) {
  const recordings = new WeakMap();
  let pending = Promise.resolve();

  function write(replay) {
    const name = replay.savedAt.replace(/[:.]/g, '-') + '-' + randomBytes(6).toString('hex') + '.json.gz';
    const destination = path.join(directory, name);
    pending = pending.then(async () => {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const data = await compress(JSON.stringify(replay), { level: 3 });
      await writeFile(destination + '.tmp', data, { mode: 0o600, flag: 'wx' });
      await rename(destination + '.tmp', destination);
      return destination;
    }).catch(async error => {
      await rm(destination + '.tmp', { force: true }).catch(() => {});
      console.error('Could not save Normal Zone win replay:', error.message);
      return null;
    });
    return pending;
  }

  function capture(arena, delta) {
    const { world, round } = arena;
    if (world.mode !== 'versus' || (world.phase !== 'playing' && world.result !== 'winner')) return;

    const atMs = Math.round(world.time * 1000);
    let recording = recordings.get(arena);
    let frame;
    if (!recording || recording.round !== round) {
      const { waiting, ...state } = world;
      recording = {
        round, checkpoint: { atMs, world: structuredClone(state) }, frames: [], highlights: [], lastEventId: 0, saved: false,
      };
      recordings.set(arena, recording);
    } else if (!recording.saved) {
      const { players, removed } = delta;
      const { waiting, ...changes } = delta.changes;
      frame = structuredClone({ atMs, changes, players, removed });
      recording.frames.push(frame);
    }
    if (recording.saved) return;

    const cutoff = atMs - replayWindowMs;
    while (recording.frames.length && (recording.frames[0].atMs <= cutoff || recording.frames.length > maxFrames)) {
      const frame = recording.frames.shift();
      recording.checkpoint = { atMs: frame.atMs, world: applyDelta(recording.checkpoint.world, frame) };
    }
    captureHeartLosses(recording, world, frame);

    if (world.result === 'winner') {
      recording.saved = true;
      const winners = world.players
        .filter(player => world.winnerTeam != null ? player.team === world.winnerTeam : player.id === world.winner)
        .map(({ id, name, color }) => ({ id, name, color }));
      const stageName = stages[world.stage]?.name || world.stage;
      const unranked = Boolean(arena.roundUnranked);
      const finalStart = Math.max(recording.checkpoint.atMs, cutoff);
      const highlights = recording.highlights.filter(clip => clip.endsAtMs < finalStart);
      const leadIn = recording.highlights.find(clip => clip.startsAtMs < finalStart && clip.endsAtMs >= finalStart);
      const ready = write({
        format: 'bomberman-replay', version: 1, savedAt: new Date().toISOString(), sessionId: arena.sessionId, round,
        stage: world.stage, stageName, result: world.result, winnerTeam: world.winnerTeam ?? null, winners, unranked,
        startsAtMs: leadIn?.startsAtMs ?? finalStart, winnerAtMs: atMs, celebrationMs,
        checkpoint: leadIn?.checkpoint ?? recording.checkpoint,
        frames: leadIn
          ? [...leadIn.frames.filter(frame => frame.atMs <= recording.checkpoint.atMs), ...recording.frames]
          : recording.frames,
        ...(highlights.length ? { highlights } : {}),
      });
      return { round, stageName, winners, unranked, ready };
    }
  }

  return { capture, flush: () => pending };
}

module.exports = { createReplayArchive, applyDelta };
