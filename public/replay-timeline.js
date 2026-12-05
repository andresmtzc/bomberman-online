(function (root) {
  'use strict';

  function applyDelta(world, { changes, players, removed }) {
    const bySlot = new Map(world.players.map(player => [player.id, player]));
    for (const id of removed) bySlot.delete(id);
    for (const patch of players) bySlot.set(patch.id, { ...bySlot.get(patch.id), ...patch });
    return { ...world, ...changes, players: [...bySlot.values()] };
  }

  function createSegment({ checkpoint, frames, startsAtMs, endsAtMs }, celebrationMs) {
    const snapshots = [checkpoint];
    const soundCues = [];
    const heartLosses = [];
    const heard = new Set();
    const lastSoundAt = celebrationMs ? endsAtMs : endsAtMs - 1;

    function addSounds(events, world) {
      for (const event of events || []) {
        const atMs = Math.round(event.time * 1000);
        if (!Number.isFinite(atMs) || atMs < startsAtMs || atMs > lastSoundAt || heard.has(event.id)) continue;
        heard.add(event.id);
        const offset = atMs - startsAtMs;
        soundCues.push({ offset, type: event.type });
        if (event.type === 'hurt' || (event.type === 'ko' && world.players.some(player =>
          player.id === event.playerId && player.knockout === 'blast'))) heartLosses.push({ offset, playerId: event.playerId });
      }
    }

    addSounds(checkpoint.world.events, checkpoint.world);
    for (const frame of frames) {
      const world = applyDelta(snapshots.at(-1).world, frame);
      snapshots.push({ atMs: frame.atMs, world });
      addSounds(frame.changes.events, world);
      if (frame.atMs >= startsAtMs && frame.atMs <= lastSoundAt && frame.changes.rush && !snapshots.at(-2).world.rush) {
        soundCues.push({ offset: frame.atMs - startsAtMs, type: 'hurry' });
      }
    }
    if (celebrationMs) soundCues.push({ offset: endsAtMs - startsAtMs, type: 'win' });
    soundCues.sort((a, b) => a.offset - b.offset);
    const duration = endsAtMs - startsAtMs + celebrationMs;
    let cursor = 0;

    function frameAt(elapsed) {
      const at = Math.min(endsAtMs, startsAtMs + elapsed);
      if (at < snapshots[cursor].atMs) cursor = 0;
      while (cursor + 1 < snapshots.length && snapshots[cursor + 1].atMs <= at) cursor++;
      const current = snapshots[cursor];
      const next = snapshots[cursor + 1];
      let world = current.world;
      if (next) {
        const mix = (at - current.atMs) / (next.atMs - current.atMs);
        const approach = (from, to) => from + (to - from) * mix;
        const players = world.players.map(player => {
          const after = next.world.players.find(candidate => candidate.id === player.id);
          if (!after || !player.life || player.life !== after.life || player.stun !== after.stun ||
              Math.hypot(after.x - player.x, after.y - player.y) > 20) return player;
          return { ...player, x: approach(player.x, after.x), y: approach(player.y, after.y),
            walk: player.walk <= after.walk ? approach(player.walk, after.walk) : player.walk };
        });
        world = { ...world, time: approach(world.time, next.world.time), players };
      }
      const celebration = Math.max(0, startsAtMs + elapsed - endsAtMs) / 1000;
      return { world, celebration };
    }

    function playerBounds(start, end) {
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      function include(world) {
        for (const { x, y, life, stun } of world.players) {
          if ((!life && !(stun > world.time)) || !Number.isFinite(x) || !Number.isFinite(y)) continue;
          // Include room for action sprites and the winner's jump.
          left = Math.min(left, x - 36);
          right = Math.max(right, x + 36);
          top = Math.min(top, y - 48);
          bottom = Math.max(bottom, y + 38);
        }
      }
      include(frameAt(start).world);
      include(frameAt(end).world);
      // Interpolated movement is linear, so the extrema are at snapshots or clip boundaries.
      const first = startsAtMs + start;
      const last = Math.min(endsAtMs, startsAtMs + end);
      for (const { atMs, world } of snapshots) {
        if (atMs > first && atMs < last) include(world);
      }
      return Number.isFinite(left) ? { left, top, right, bottom } : null;
    }

    return { duration, frameAt, soundCues, heartLosses, playerBounds };
  }

  function createTimeline(replay) {
    const highlights = replay.highlights || [];
    const finish = { ...replay, endsAtMs: replay.winnerAtMs };
    let duration = 0;
    const soundCues = [];
    const segments = [...highlights, finish].map((window, index) => {
      const highlight = index < highlights.length;
      const segmentStart = duration;
      const segment = createSegment(window, highlight ? 0 : replay.celebrationMs);
      for (const cue of segment.soundCues) soundCues.push({ ...cue, offset: segmentStart + cue.offset });
      const hits = segment.heartLosses.map(({ offset, playerId }) => ({
        at: segmentStart + offset, start: segmentStart + Math.max(0, offset - 2_000), playerId,
      }));
      duration += segment.duration;
      return { frameAt: segment.frameAt, playerBounds: segment.playerBounds, segmentStart, end: duration, highlight, hits };
    });

    const segmentAt = elapsed => segments.find(segment => elapsed < segment.end) || segments.at(-1);
    const validStarts = new Set(segments.flatMap(segment => [segment.segmentStart, ...segment.hits.map(hit => hit.start)]));

    function frameAt(elapsed) {
      const { frameAt, segmentStart, highlight } = segmentAt(elapsed);
      return { ...frameAt(elapsed - segmentStart), segmentStart, highlight };
    }

    function momentAt(elapsed) {
      const segment = segmentAt(elapsed);
      let distance = segment.highlight ? Infinity : 1_000;
      let nearest;
      for (const hit of segment.hits) {
        const gap = Math.abs(elapsed - hit.at);
        if (gap < distance) {
          distance = gap;
          nearest = hit;
        }
      }
      return { segment, hit: nearest };
    }

    function shareStart(elapsed) {
      const { segment, hit } = momentAt(elapsed);
      return hit?.start ?? segment.segmentStart;
    }

    function exportWindow(elapsed) {
      const { segment, hit } = momentAt(elapsed);
      const moment = hit?.at ?? (segment.highlight ? elapsed : segment.end - replay.celebrationMs);
      const start = Math.max(segment.segmentStart, moment - 2_000);
      const end = Math.min(segment.end, moment + 2_000);
      return { start, end, bounds: segment.playerBounds(start - segment.segmentStart, end - segment.segmentStart) };
    }

    return { duration, frameAt, soundCues, validStarts, shareStart, exportWindow };
  }

  const api = { applyDelta, createTimeline };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReplayTimeline = api;
})(globalThis);
