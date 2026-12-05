'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { mkdtemp, readdir, readFile, rm, stat } = require('node:fs/promises');
const { gunzipSync } = require('node:zlib');
const { createReplayArchive, applyDelta } = require('../game/replays');
const { createTimeline } = require('../public/replay-timeline');
const { makeServer } = require('../server');

test('a win archives the last eight seconds privately as one reconstructable file', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'normal-zone-replays-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const archive = createReplayArchive(directory, 4_000);
  const world = {
    mode: 'versus', phase: 'playing', stage: 'sand', time: 0,
    map: [[0, 0]], waiting: [{ name: 'Spectator' }],
    players: [{ id: 1, x: 50, name: 'tadao', color: 'white' }, { id: 2, x: 80, name: 'zaha', color: 'red' }],
  };
  const arena = { world, round: 1, sessionId: '7854e884-c51a-4fd0-be91-39ff50c50a46' };
  archive.capture(arena, { changes: {}, players: [], removed: [] });
  for (let step = 1; step < 300; step++) {
    world.time = step / 30;
    world.players[0].x = 50 + step / 3;
    if (step === 179) world.map[0][1] = 2;
    if (step === 181) world.map[0][1] = 0;
    archive.capture(arena, {
      changes: { time: world.time, map: world.map },
      players: [{ id: 1, x: world.players[0].x }], removed: [],
    });
  }
  Object.assign(world, { time: 10, phase: 'finished', result: 'winner', winner: 1 });
  const finish = { changes: { time: 10, phase: 'finished', result: 'winner', winner: 1 }, players: [], removed: [2] };
  world.players.pop();
  archive.capture(arena, finish);
  archive.capture(arena, finish);
  arena.round++;
  Object.assign(world, { phase: 'finished', result: 'draw' });
  archive.capture(arena, finish);
  await archive.flush();

  const files = await readdir(directory);
  assert.equal(files.length, 1);
  assert.match(files[0], /\.json\.gz$/);
  const file = path.join(directory, files[0]);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  const binary = await readFile(file);
  const text = gunzipSync(binary).toString('utf8');
  const replay = JSON.parse(text);
  assert.equal(replay.sessionId, arena.sessionId);
  assert.equal(replay.startsAtMs, 2_000);
  assert.equal(replay.winnerAtMs, 10_000);
  assert.equal(replay.checkpoint.world.players[0].x, 70);
  assert.equal(replay.celebrationMs, 4_000);
  assert.deepEqual(replay.winners, [{ id: 1, name: 'tadao', color: 'white' }]);
  assert.equal(replay.stage, 'sand');
  assert.equal(replay.stageName, 'Sand Ruins');
  assert.equal(replay.result, 'winner');
  assert(!text.includes('Spectator'));
  assert(replay.frames.some(frame => frame.changes.map?.[0][1] === 2), 'keeps old board states after the source map changes');
  const final = replay.frames.reduce(applyDelta, replay.checkpoint.world);
  assert.equal(final.result, 'winner');
  assert.equal(final.winner, 1);
  assert.deepEqual(final.players.map(player => player.id), [1]);
  t.diagnostic(`Sample replay: ${binary.length} bytes compressed from ${Buffer.byteLength(text)} bytes of JSON.`);
});

test('a replay archive cannot be placed in the public web directory', () => {
  assert.throws(() => makeServer({ replayDirectory: path.join(__dirname, '../public/replays') }), /outside the public/);
});

test('earlier heart losses keep short windows and merge overlapping footage into the finish', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'normal-zone-heart-loss-replays-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const archive = createReplayArchive(directory, 4_000);
  const injuries = new Map([[1, 'hurt'], [5, 'hurt'], [12, 'hurt'], [14, 'hurt'], [21, 'hurt'],
    [22.5, 'rock'], [27, 'blast'], [31, 'hurt'], [35, 'hurt']]);
  const player = { id: 1, name: 'Luz', color: 'red', x: 20, y: 20, life: 3 };
  const opponent = { id: 2, name: 'Sol', color: 'white', x: 40, y: 20, life: 3 };
  const world = { mode: 'versus', phase: 'playing', stage: 'forest', time: 0, players: [player, opponent], events: [] };
  const arena = { world, round: 1, sessionId: 'local-test' };
  archive.capture(arena, { changes: {}, players: [], removed: [] });
  let eventId = 0;
  let clip;
  for (let step = 1; step <= 160; step++) {
    world.time = step / 4;
    player.x += 1;
    world.events = world.events.filter(event => world.time - event.time < .75);
    const injury = injuries.get(world.time);
    if (injury) {
      opponent.knockout = injury === 'hurt' ? null : injury;
      world.events.push({ id: ++eventId, type: injury === 'hurt' ? 'hurt' : 'ko', time: world.time, playerId: opponent.id });
    }
    const changes = { time: world.time, events: world.events };
    if (step === 160) Object.assign(world, Object.assign(changes, { phase: 'finished', result: 'winner', winner: player.id }));
    clip = archive.capture(arena, { changes, players: [{ id: player.id, x: player.x }, opponent], removed: [] });
  }
  const replay = JSON.parse(gunzipSync(await readFile(await clip.ready)));
  assert.deepEqual(replay.highlights.map(({ startsAtMs, endsAtMs }) => [startsAtMs, endsAtMs]), [
    [0, 7_000], [10_000, 16_000], [19_000, 23_000],
  ]);
  assert.equal(replay.startsAtMs, 25_000);
  assert(replay.frames.every((frame, i, frames) => !i || frames[i - 1].atMs < frame.atMs));
  assert.equal(replay.frames.find(frame => frame.atMs === 32_000).players[0].x, 148);
  const timeline = createTimeline(replay);
  assert.equal(timeline.duration, 36_000);
  assert.equal(timeline.frameAt(6_875).world.time, 6.875);
  assert.equal(timeline.frameAt(7_000).world.time, 10);
  assert.equal(timeline.frameAt(17_000).world.time, 25);
  assert.equal(timeline.frameAt(17_000).highlight, false);
  assert.deepEqual(timeline.soundCues.filter(cue => cue.type === 'hurt').map(cue => cue.offset),
    [1_000, 5_000, 9_000, 11_000, 15_000, 23_000, 27_000]);
  assert.deepEqual(timeline.soundCues.at(-1), { offset: 32_000, type: 'win' });
  assert.deepEqual(timeline.chapters.map(chapter => chapter.at),
    [1_000, 9_000, 15_000, 19_000, 32_000]);
  assert.deepEqual(timeline.chapters[0], { at: 1_000, start: 0, end: 7_000, finish: false });
  assert.deepEqual(timeline.chapters[3], { at: 19_000, start: 17_000, end: 29_000, finish: false });
  assert.deepEqual(timeline.chapters.at(-1), { at: 32_000, start: 30_000, end: 36_000, finish: true });
  assert.equal(timeline.chapterForLink(0, 1_000), timeline.chapters[0]);
  const olderLink = timeline.chapterForLink(3_000, 5_000);
  assert.equal(olderLink.start, 3_000);
  assert.equal(olderLink.group, timeline.chapters[0]);
  assert.equal(timeline.chapterForLink(3_100, 5_000), null);
  assert.deepEqual(timeline.exportWindow(0, 1_000), {
    start: 0, end: 7_000, bounds: { left: -16, top: -28, right: 84, bottom: 58 },
  });
  assert.deepEqual(timeline.exportWindow(3_000, 5_000), {
    start: 3_000, end: 7_000, bounds: { left: -4, top: -28, right: 84, bottom: 58 },
  });
  assert.equal(timeline.shareStart(1_050), 0, 'sharing the first hit keeps its lead-in');
  assert.equal(timeline.shareStart(5_050), 3_000, 'sharing the next hit starts two seconds before it, inside the merged clip');
  assert.ok(timeline.validStarts.has(3_000));
  assert.equal(timeline.shareStart(27_200), 25_000, 'a nearby heart loss can also be shared during the finish');
  assert.equal(timeline.shareStart(33_000), 17_000, 'sharing the celebration starts with the finish');
  assert.deepEqual(timeline.exportWindow(5_050), {
    start: 3_000, end: 7_000, bounds: { left: -4, top: -28, right: 84, bottom: 58 },
  });
  assert.deepEqual(timeline.exportWindow(33_000), {
    start: 30_000, end: 34_000, bounds: { left: 4, top: -28, right: 216, bottom: 58 },
  });
});

test('the GIF crop includes every player at their farthest positions during the clip', () => {
  const timeline = createTimeline({
    startsAtMs: 0, winnerAtMs: 5_000, celebrationMs: 4_000,
    checkpoint: { atMs: 0, world: { time: 0, players: [
      { id: 1, x: 160, y: 130, life: 3 }, { id: 2, x: 210, y: 130, life: 1 },
      { id: 3, x: 260, y: 130, life: 2 }, { id: 4, x: 410, y: 250, life: 0, stun: 0 },
    ] } },
    frames: [
      { atMs: 4_100, changes: { time: 4.1 }, removed: [], players: [
        { id: 1, x: 60, y: 80 }, { id: 2, x: 190, y: 230 }, { id: 3, x: 360, y: 140 },
      ] },
      { atMs: 5_000, changes: { time: 5, result: 'winner', winner: 1 },
        removed: [2, 3], players: [{ id: 1, x: 200, y: 130 }] },
    ],
  });
  assert.deepEqual(timeline.exportWindow(5_500), {
    start: 3_000, end: 7_000, bounds: { left: 24, top: 32, right: 396, bottom: 268 },
  });
});
