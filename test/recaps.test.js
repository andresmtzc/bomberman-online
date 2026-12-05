'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { gzipSync } = require('node:zlib');
const os = require('node:os');
const path = require('node:path');
const { createSessionRecaps } = require('../game/recaps');
const { ownerFor } = require('../game/recap-history');
const { createTimeline } = require('../public/replay-timeline');

function request(recaps, pathname, token, cookie, createShare = false) {
  return new Promise((resolve, reject) => {
    const headers = {};
    let code;
    const res = {
      setHeader(name, value) { headers[name] = value; },
      writeHead(value, extra) { code = value; Object.assign(headers, extra); return this; },
      end(body) { resolve({ code, headers, body }); },
    };
    const req = { headers: { authorization: 'Bearer ' + token, cookie }, method: createShare ? 'POST' : 'GET' };
    const result = createShare ? recaps.share(req, res, pathname) : recaps.serve(req, res, pathname);
    result.catch(reject);
  });
}

test('recap grants are private, session-specific snapshots with tied ranks and ordered clips', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'normal-zone-recap-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'clip.json.gz');
  await writeFile(file, gzipSync('{"result":"winner"}'));
  const recaps = createSessionRecaps();
  function arena(names) {
    return {
      seats: new Map(names.map((name, index) => [index + 1, { profile: { name } }])),
      world: { players: names.map((_, index) => ({ id: index + 1, team: index < 2 ? 1 : 2, color: 'white' })) },
    };
  }
  const first = arena(['Luz', 'Sol', 'Rio', 'Mar']);
  const other = arena(['Kai', 'Ari']);
  const members = recaps.beginRound(first);
  recaps.beginRound(other);
  recaps.recordWin(members, { result: 'winner', teamMode: true, winnerTeam: 1 });
  first.recap.clips.push({ round: 2, stageName: 'Columns', winners: [], ready: Promise.resolve(file) });
  first.recap.clips.push({ round: 3, stageName: 'Cavern', winners: [], ready: Promise.resolve(file) });

  assert.equal(recaps.grant(first, other.seats.get(1)), null);
  assert.equal((await request(recaps, '/api/recap', '')).code, 404);
  const token = recaps.grant(first, first.seats.get(1));
  const otherToken = recaps.grant(other, other.seats.get(1));
  assert.equal((await request(recaps, '/api/recap/replays/0', otherToken)).code, 404);
  const result = await request(recaps, '/api/recap', token);
  assert.equal(result.code, 200);
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
  const recap = JSON.parse(result.body);
  assert.deepEqual(recap.standings.map(({ rank, name, wins }) => [rank, name, wins]), [
    [1, 'Luz', 1], [1, 'Sol', 1], [3, 'Rio', 0], [3, 'Mar', 0],
  ]);
  assert.deepEqual(recap.clips.map(clip => clip.stageName), ['Columns', 'Cavern']);
  assert(!result.body.includes(file));
  const replay = await request(recaps, '/api/recap/replays/0', token);
  assert.equal(replay.code, 200);
  assert.equal(replay.headers['Content-Encoding'], 'gzip');
});

test('standings keep everyone who played across a change in the arena roster', async () => {
  const recaps = createSessionRecaps();
  const arena = { seats: new Map(Array.from({ length: 6 }, (_, i) => [i + 1, { profile: { name: 'Bomber ' + (i + 1) } }])),
    world: { players: Array.from({ length: 6 }, (_, i) => ({ id: i + 1, color: 'white' })) } };
  recaps.beginRound(arena);
  const departed = arena.seats.get(6);
  arena.seats.set(6, { profile: { name: 'Bomber 7' } });
  recaps.beginRound(arena);
  const token = recaps.grant(arena, departed);
  const recap = JSON.parse((await request(recaps, '/api/recap', token)).body);
  assert.equal(recap.standings.length, 7);
  assert.deepEqual(recap.standings.slice(-2).map(({ name }) => name), ['Bomber 6', 'Bomber 7']);
});

test('history and play counts survive reopening the private archive and only participants can retrieve clips', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'normal-zone-recap-history-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const session = '66e1c954-2056-492c-8f1c-a8f24cea2cbf';
  const secondSession = '98ca211d-b3bc-480c-8f69-0e14d49abdbb';
  const browser = value => 'normal-zone-history=' + value.repeat(48);
  const luz = browser('a'), sol = browser('b'), stranger = browser('c');
  const owner = cookie => ownerFor({ headers: { cookie } });
  const filename = '2026-12-05T12-00-00-000Z-111111111111.json.gz';
  const file = path.join(directory, filename);
  await writeFile(file, gzipSync('{"result":"winner"}'));
  const recaps = createSessionRecaps(directory);
  let responseCookie;
  recaps.enableBrowser({ headers: {} }, { setHeader(name, value) { responseCookie = value; } }, true);
  assert.match(responseCookie, /^normal-zone-history=[a-f0-9]{48};.*HttpOnly; SameSite=Strict; Secure$/);
  assert.equal(recaps.notePlay(owner(luz)), 1);
  assert.equal(recaps.notePlay(owner(luz)), null);
  assert.equal(recaps.notePlay(owner(sol)), 2);
  function arena(id, cookies) {
    return { sessionId: id,
      seats: new Map(cookies.map((cookie, i) => [i + 1, { profile: { name: i ? 'Sol' : 'Luz' }, historyOwner: owner(cookie) }])),
      world: { players: cookies.map((_, i) => ({ id: i + 1, color: 'white' })) } };
  }
  const first = arena(session, [luz, sol]);
  recaps.recordWin(recaps.beginRound(first), { result: 'winner', winner: 1 });
  recaps.addClip(first, { round: 1, stageName: 'Normal Zone', winners: [], ready: Promise.resolve(file) });
  const second = arena(secondSession, [luz]);
  recaps.beginRound(second);
  recaps.save(second);
  await recaps.flush();

  const restored = createSessionRecaps(directory);
  assert.equal(restored.playedCount(), 2);
  assert.equal(restored.notePlay(owner(luz)), null);
  const list = JSON.parse((await request(restored, '/api/recap/history', null, luz)).body).sessions;
  assert.deepEqual(new Set(list.map(entry => entry.id)), new Set([session, secondSession]));
  assert.deepEqual(JSON.parse((await request(restored, '/api/recap/history', null, sol)).body).sessions.map(entry => entry.id), [session]);
  assert.deepEqual(JSON.parse((await request(restored, '/api/recap/history', null, stranger)).body).sessions, []);
  const route = '/api/recap/history/' + session;
  assert.equal((await request(restored, route)).code, 404);
  assert.equal((await request(restored, route + '/replays/0', null, stranger)).code, 404);
  const recap = await request(restored, route, null, sol);
  assert.equal(recap.headers['Cache-Control'], 'private, no-store');
  assert.equal(JSON.parse(recap.body).standings[0].wins, 1);
  assert(!recap.body.includes(filename) && !recap.body.includes(owner(sol)));
  assert.equal((await request(restored, route + '/replays/0', null, sol)).headers['Content-Encoding'], 'gzip');

  assert.equal((await request(restored, session, null, stranger, true)).code, 404);
  const shared = JSON.parse((await request(restored, session, null, sol, true)).body).path;
  const key = shared.split('/').at(-1);
  assert.match(shared, /^\/r\/[a-f0-9]{48}$/);
  assert.equal(restored.hasShare(session), false);
  assert.equal(JSON.parse((await request(restored, session, null, luz, true)).body).path, shared);
  const publicRoute = '/api/recap/shared/' + key;
  assert.equal((await request(restored, publicRoute + '/replays/0')).code, 200);
  const publicRecap = JSON.parse((await request(restored, publicRoute)).body);
  assert.equal(publicRecap.clips.length, 1);
  assert.equal(publicRecap.id, undefined);
  assert.equal((await request(restored, route)).code, 404, 'sharing does not open the private session endpoint');

  restored.addClip(first, { round: 2, stageName: 'Cavern', winners: [], ready: Promise.resolve(file) });
  await restored.flush();
  const reopened = createSessionRecaps(directory);
  assert.equal(reopened.hasShare(key), true);
  assert.equal((await request(reopened, publicRoute + '/replays/1')).code, 404, 'rounds saved after sharing stay off the link');
  assert.equal((await request(reopened, route + '/replays/1', null, luz)).code, 200);
});

test('the replay clock interpolates movement and holds the winning frame for celebration', () => {
  const replay = createTimeline({
    startsAtMs: 15_000, winnerAtMs: 16_000, celebrationMs: 4_000,
    checkpoint: { atMs: 15_000, world: { time: 15, players: [{ id: 1, x: 40, y: 50, life: 3 }] } },
    frames: [{ atMs: 15_100, changes: { time: 15.1 }, players: [{ id: 1, x: 48 }], removed: [] },
      { atMs: 16_000, changes: { time: 16, result: 'winner', winner: 1 }, players: [], removed: [] }],
  });
  assert.equal(replay.frameAt(50).world.players[0].x, 44);
  const win = replay.frameAt(3_000);
  assert.equal(win.world.winner, 1);
  assert.equal(win.world.time, 16);
  assert.equal(win.celebration, 2);
  assert.equal(replay.duration, 5_000);
  assert.equal(replay.frameAt(0).world.players[0].x, 40);
  assert.deepEqual(replay.soundCues, [{ offset: 1_000, type: 'win' }]);
});

test('replays reuse retained sound events at their original times without repeating them', () => {
  const plant = { id: 2, type: 'plant', time: 15.15 };
  const blast = { id: 3, type: 'blast', time: 15.8 };
  const hurt = { id: 4, type: 'hurt', time: 15.8 };
  const timeline = createTimeline({
    startsAtMs: 15_150, winnerAtMs: 16_000, celebrationMs: 4_000,
    checkpoint: { atMs: 15_150, world: { time: 15.15, players: [], events: [{ id: 1, type: 'punch', time: 15.05 }, plant] } },
    frames: [
      { atMs: 15_300, changes: { events: [plant], rush: {} }, players: [], removed: [] },
      { atMs: 15_850, changes: { events: [plant, blast, hurt], rush: {} }, players: [], removed: [] },
      { atMs: 16_000, changes: { events: [blast, hurt], result: 'winner' }, players: [], removed: [] },
    ],
  });
  assert.deepEqual(timeline.soundCues, [
    { offset: 0, type: 'plant' }, { offset: 150, type: 'hurry' }, { offset: 650, type: 'blast' },
    { offset: 650, type: 'hurt' }, { offset: 850, type: 'win' },
  ]);
});
