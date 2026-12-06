'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { mkdtemp, readdir, readFile, rm } = require('node:fs/promises');
const os = require('node:os');
const { createRequire } = require('node:module');
const path = require('node:path');
const vm = require('node:vm');
const { gunzipSync } = require('node:zlib');
const Wire = require('../public/wire');

const filename = require.resolve('../server');
const serverRequire = createRequire(filename);
const source = new vm.Script(readFileSync(filename, 'utf8'), { filename });
const Sim = require('../game/simulation');

// Drive the server's actual connection handlers and timer with a virtual clock.
// Network packets and setImmediate callbacks can run between two simulation ticks.
function host(options) {
  let now = 0, timer, hub, world;
  const immediate = [], heartbeats = [], module = { exports: {} };
  class Hub extends EventEmitter { constructor() { super(); hub = this; } }
  const simulation = { ...Sim, createGame(rules) { world = Sim.createGame(rules); return world; } };
  source.runInNewContext({
    module, __dirname: path.dirname(filename), process: { env: {} }, URL, Buffer,
    require(id) {
      if (id === './game/simulation') return simulation;
      if (id === 'ws') return { WebSocketServer: Hub, WebSocket: { OPEN: 1 } };
      return serverRequire(id);
    },
    performance: { now: () => now }, setImmediate: fn => immediate.push(fn),
    setInterval(fn) {
      if (!timer) timer = fn;
      else heartbeats.push(fn);
      return { unref() {} };
    },
    setTimeout() {}, clearTimeout() {}, clearInterval() {},
  });
  module.exports.makeServer(options);
  function flush() { while (immediate.length) immediate.shift()(); }
  function step(ms) { now += ms; timer(); flush(); }
  function run(ms) {
    const end = now + ms;
    while (now < end) step(Math.min(8, end - now));
  }
  function join(wire, rejoinToken, profile = {}) {
    const socket = new EventEmitter(), states = [], probes = [];
    let seq = 0, round = 1, seats, bombs, role, recap;
    Object.assign(socket, { readyState: 1, bufferedAmount: 0, send(data) {
      const msg = typeof data === 'string' ? JSON.parse(data) : Wire.decodeState(data, seats, bombs);
      if (msg.t === 'joined') {
        role = msg;
        seq = 0;
      }
      if (msg.t === 'probe') probes.push(msg.nonce);
      if (msg.t === 'recap-ready') recap = msg.token;
      if (msg.t === 'state') {
        round = msg.round;
        seats = msg.seats;
        bombs = msg.world?.bombs ?? msg.changes.bombs ?? bombs;
        states.push(msg);
      }
    } });
    const send = msg => socket.emit('message', JSON.stringify(msg), false);
    hub.emit('connection', socket);
    const heartbeat = heartbeats.at(-1);
    send({ t: 'join', game: 'a'.repeat(32), wire, token: rejoinToken, ...profile });
    function input(dir, action) {
      const message = { t: 'input', round, seq: ++seq, dir, action };
      if (wire === Wire.VERSION) socket.emit('message', Wire.encodeInput(message), true);
      else send(message);
    }
    return { socket, states, probes, heartbeat, get token() { return role?.token; }, get role() { return role; },
      get recap() { return recap; }, input, send };
  }
  return { join, step, run, flush, get world() { return world; } };
}

test('the server counts each round once, keeps progress on rejoin, and applies shared beginner caps', () => {
  const game = host();
  const browser = { profileId: '1'.repeat(32), name: 'Luz' };
  const a = game.join(Wire.VERSION, undefined, browser);
  const b = game.join(Wire.VERSION, undefined, { profileId: '2'.repeat(32), name: 'Sol' });
  assert.equal(game.world.beginnerCaps, true);
  for (let round = 0; round < 10; round++) {
    game.run(10_050);
    assert.equal(game.world.phase, 'playing');
    assert.deepEqual(Sim.roundCaps(game.world), { capacity: 4, speed: 4, range: 6 });
    game.world.players[round % 2].life = 0;
    game.step(17);
    assert.deepEqual(game.world.players.map(player => player.survival), round === 9 ? [50, 50] : [null, null]);
    game.run(4_050);
    assert.equal(game.world.phase, 'countdown');
  }
  assert.equal(game.world.beginnerCaps, false);
  a.socket.readyState = 3;
  a.socket.emit('close', 1006);
  const again = game.join(Wire.VERSION, undefined, browser);
  assert.equal(again.token, a.token);
  again.send({ t: 'name', name: 'Luz Norte' });
  assert.equal(game.world.players.find(p => p.id === 1).name, 'Luz Norte');
  assert.equal(game.world.players.find(p => p.id === 1).survival, 50);
  const newcomer = game.join(Wire.VERSION, undefined, { profileId: '3'.repeat(32) });
  assert.equal(game.world.beginnerCaps, true);
  newcomer.socket.readyState = 3;
  newcomer.socket.emit('close', 4001);
  assert.equal(game.world.beginnerCaps, false);
  b.socket.readyState = 3;
  b.socket.emit('close', 4001);
  assert.equal(game.world.players.at(0).survival, 50);
});

test('duplicate tabs spectate and can transfer the same profiled player mid-round', () => {
  const game = host();
  const browser = { profileId: '1'.repeat(32), name: 'Luz' };
  const first = game.join(Wire.VERSION, undefined, { ...browser, instance: 'a'.repeat(32) });
  const other = game.join(Wire.VERSION, undefined, { profileId: '2'.repeat(32) });
  game.run(10_050);
  game.world.players[1].life = 0;
  game.step(17);
  game.run(14_100);
  assert.equal(game.world.phase, 'playing');
  const priorWorld = game.world;
  const firstToken = first.token;
  const second = game.join(Wire.VERSION, firstToken, { ...browser, instance: 'b'.repeat(32) });
  assert.equal(second.role.spectating, true);
  assert.equal(second.role.slot, null);
  second.send({ t: 'leave-recap' });
  assert.equal(second.recap, null);
  assert.equal(second.states.at(-1).seats.length, 2);
  second.heartbeat();
  assert.deepEqual(second.probes, []);
  second.send({ t: 'take-seat' });
  assert.equal(first.role.spectating, true);
  assert.equal(second.role.slot, 1);
  first.input('right', 'bomb');
  assert.equal(first.socket.readyState, 1, 'late binary input does not disconnect the old tab');
  assert.equal(game.world.bombs.length, 0, 'late input cannot act on the transferred player');
  first.send({ t: 'leave-recap' });
  assert.match(first.recap, /^[a-f0-9]{48}$/);
  assert.notEqual(second.token, firstToken);
  assert.equal(game.world, priorWorld);
  assert.equal(game.world.players[0].survival, null);
  assert.equal(second.probes.length, 1);
  game.step(75);
  second.send({ t: 'probe-ack', nonce: second.probes[0] });
  first.send({ t: 'name', name: 'Wrong' });
  assert.equal(game.world.players[0].name, 'Luz');
  second.send({ t: 'name', name: '123456789012' });
  assert.equal(game.world.players[0].name, '1234567890');
  assert.equal(other.states.at(-1).seats.length, 2);
  assert.equal(second.states.at(-1).seats.find(row => row[0] === second.role.slot)[3], 75);
  first.send({ t: 'take-seat' });
  assert.equal(first.role.slot, 1);
  assert.equal(second.role.spectating, true);
  assert.equal(game.world, priorWorld);
});

test('mobile can activate Kids Mode before play, and the whole round is unscored', () => {
  const game = host();
  const mobile = game.join(Wire.VERSION, undefined, { touchAssist: true, profileId: '1'.repeat(32) });
  const desktop = game.join(Wire.VERSION, undefined, { profileId: '2'.repeat(32) });
  const sequence = ['punch', 'bomb', 'punch', 'bomb', 'punch', 'punch', 'punch'];
  for (const action of sequence) {
    desktop.send({ t: 'tap', action });
    mobile.send({ t: 'tap', action });
  }
  assert.equal(game.world.players[0].kidsMode, true);
  assert.equal(game.world.players[1].kidsMode, undefined);
  game.run(10_050);
  game.world.players[1].life = 0;
  game.step(17);
  assert.equal(game.world.winner, 1);
  assert.deepEqual(game.world.players.map(p => p.survival), [null, null]);
});

test('the host groups wins by arena lifetime without exposing the replay session in live packets', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'normal-zone-match-replay-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const game = host({ replayDirectory: directory });
  const browser = { profileId: '1'.repeat(32), name: 'Luz' };
  const player = game.join(Wire.VERSION, undefined, browser);
  const opponent = game.join(Wire.VERSION, undefined, { name: 'Sol' });
  game.run(10_050);
  player.input('right');
  game.run(500);
  player.input(null, 'bomb');
  game.run(150);
  game.world.players[1].life = 0;
  game.step(17);
  assert.equal(player.states.at(-1).changes.result, 'winner');
  assert.equal(Object.hasOwn(player.states.at(-1).changes, 'replay'), false);
  assert.equal(Object.hasOwn(player.role, 'sessionId'), false);
  assert.equal(Object.hasOwn(player.states[0].world, 'sessionId'), false);

  function disconnect(peer, code) {
    peer.socket.readyState = 3;
    peer.socket.emit('close', code);
  }
  disconnect(player, 1006);
  const reconnected = game.join(Wire.VERSION, undefined, browser);
  game.run(14_100);
  assert.equal(game.world.phase, 'playing');
  game.world.players[0].life = 0;
  game.step(17);

  disconnect(reconnected, 4001);
  disconnect(opponent, 4001);
  const next = game.join(Wire.VERSION, undefined, { name: 'Zaha' });
  game.join(Wire.VERSION, undefined, { name: 'Rem' });
  assert.equal(next.role.game, player.role.game, 'the same URL starts a new session once the arena closes');
  game.run(10_050);
  game.world.players[1].life = 0;
  game.step(17);

  let files = [];
  const deadline = Date.now() + 2_000;
  while (files.length < 3 && Date.now() < deadline) {
    files = (await readdir(directory)).filter(name => name.endsWith('.json.gz'));
    if (files.length < 3) await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(files.length, 3);
  const replays = await Promise.all(files.map(async file => JSON.parse(gunzipSync(await readFile(path.join(directory, file))))));
  const byWinner = Object.fromEntries(replays.map(replay => [replay.winners[0].name, replay]));
  assert.match(byWinner.Luz.sessionId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(byWinner.Luz.sessionId, byWinner.Sol.sessionId);
  assert.notEqual(byWinner.Luz.sessionId, byWinner.Zaha.sessionId);
  assert.equal(byWinner.Sol.round, byWinner.Luz.round + 1);
  assert.equal(byWinner.Zaha.round, byWinner.Luz.round);
  assert(byWinner.Luz.frames.some(frame => frame.changes.bombs?.length), 'bomb state is recorded');
  assert.equal(byWinner.Luz.frames.at(-1).changes.result, 'winner');
});

test('the host picks one stage per round and exhausts the rotation before reusing a look', () => {
  const game = host({ stageRandom: () => .81 });
  const peer = game.join(Wire.VERSION);
  const chosen = [peer.states.at(-1).world.stage];
  for (let i = 0; i < 7; i++) {
    peer.send({ t: 'restart' });
    chosen.push(peer.states.at(-1).world.stage);
  }
  const ids = Object.keys(require('../public/assets/stages.json'));
  assert.deepEqual(chosen.slice(0, 6).sort(), ids.sort());
  assert.ok(chosen.every((stage, i) => stage !== chosen[i - 1]));
  const guest = game.join(Wire.VERSION);
  const stage = peer.states.at(-1).world.stage;
  assert.equal(guest.states.at(-1).world.stage, stage);
  const late = game.join(Wire.VERSION);
  assert.equal(late.states.at(-1).world.stage, stage, 'a countdown join keeps the selected look');
  game.run(10_050);
  assert.equal(game.world.stage, stage);
});

test('idle arenas send clock keepalives, movement runs at 30 Hz, and catch-up emits one fresh state', () => {
  const game = host(), p = game.join();
  assert.ok(p.states[0].world, 'joining receives the complete arena immediately');
  p.states.length = 0;
  game.run(1_000);
  assert.ok(p.states.length >= 3 && p.states.length <= 4, 'idle arena sends about four packets per second');
  assert.ok(p.states.every(packet => typeof packet.changes.time === 'number'));

  p.states.length = 0;
  p.input('right');
  game.step(17);
  assert.equal(p.states.length, 1, 'first direction is published on its first simulation tick');
  assert.ok(p.states[0].players[0].x > 50);
  assert.equal(p.states[0].seats[0][1], 1);
  p.states.length = 0;
  game.run(500);
  assert.ok(p.states.length >= 14 && p.states.length <= 16);
  const before = p.states.at(-1).changes.time;
  p.states.length = 0;
  game.step(110); // Several overdue 60 Hz ticks in one event-loop turn.
  assert.equal(p.states.length, 1);
  assert.ok(p.states[0].changes.time >= before + .09, 'the catch-up state includes the elapsed simulation');
  p.input(null);
  game.step(17);
  assert.equal(p.states.at(-1).seats[0][2], null);
  assert.equal(p.states.at(-1).players[0].walking, false);
});

test('hurry warning, telegraph and landing publish even while players stand still', () => {
  const game = host();
  const p = game.join(Wire.VERSION);
  game.world.hurryAt = .017;
  game.run(2150);
  const changes = p.states.map(packet => packet.changes).filter(changes => changes?.rush);
  const [warning, telegraph] = changes;
  const landing = changes.find(change => change.rush.impacts.length);
  assert.deepEqual(warning.rush, { falling: [], impacts: [] });
  assert.equal(warning.loot.filter(item => item.maxPower).length, 1);
  assert.ok(warning.time < .04);
  assert.equal(telegraph.rush.falling[0].at, 2.017);
  assert.ok(telegraph.time < 1.185);
  assert.equal(landing.rush.impacts[0].at, 2.017);
  assert.equal(landing.map[11][2], 1);
});

test('successful actions from the same I/O turn reach both players before the next physics tick', () => {
  const game = host(), a = game.join(), b = game.join();
  game.run(10_050);
  assert.ok(a.states.some(packet => packet.changes?.phase === 'playing'));
  a.states.length = b.states.length = 0;
  a.input(null, 'bomb');
  b.input(null, 'bomb');
  for (let i = 0; i < 20; i++) a.input(null, 'bomb'); // Occupied tile; only the acknowledgement advances.
  game.flush();
  for (const peer of [a, b]) {
    assert.equal(peer.states.length, 1);
    const packet = peer.states[0];
    assert.deepEqual(packet.changes.bombs.map(bomb => bomb.owner), [1, 2]);
    assert.equal(packet.seats[0][1], 21);
    assert.equal(packet.seats[1][1], 1);
  }
  // Rejected actions must still be acknowledged without a per-input broadcast.
  a.states.length = 0;
  for (let i = 0; i < 10; i++) { a.input(null, 'punch'); game.flush(); }
  assert.equal(a.states.length, 0);
  game.run(36);
  assert.equal(a.states.length, 1);
  assert.equal(a.states[0].seats[0][1], 31);
});

for (const kind of ['throw', 'punch']) {
  test(`same-tick turn and ${kind} use the new facing even after the direction is released`, () => {
    for (const release of [false, true]) {
      const game = host(), peer = game.join(Wire.VERSION);
      const p = game.world.players[0];
      p.glove = p.punch = 1;
      if (kind === 'punch') p.x = 70;
      peer.input(null, 'bomb');
      p.x = 50;
      peer.input('right');
      if (release) peer.input(null);
      peer.input(release ? null : 'right', kind === 'throw' ? 'bomb' : 'punch');
      game.flush();
      const packet = peer.states.at(-1);
      const air = packet.changes.bombs[0].air;
      assert.equal(game.world.time, 0, 'action is sent before the next physics tick');
      assert.equal(p.dir, 'right');
      assert.equal(p.x, 50, 'a turn does not move the player between ticks');
      assert.deepEqual([air.kind, air.dx, air.dy], [kind, 1, 0]);
      assert.equal(packet.seats[0][2], release ? null : 'right');
    }
  });
}

test('a press and release between ticks moves once, while an ordinary release stops immediately', () => {
  const game = host(), peer = game.join();
  const p = game.world.players[0], initialX = p.x;
  game.step(3);
  peer.input('right');
  game.step(7);
  peer.input(null);
  for (let i = 0; i < 5; i++) { peer.input('right'); peer.input(null); }
  game.step(7);
  assert.ok(Math.abs(p.x - initialX - 74 / 60) < 1e-8, 'coalesced taps consume one simulation step');
  const afterTap = p.x;
  game.run(150);
  assert.equal(p.x, afterTap);
  peer.input('right');
  game.run(65);
  assert.ok(p.x > afterTap);
  const beforeRelease = p.x;
  peer.input(null);
  game.run(100);
  assert.equal(p.x, beforeRelease, 'an already-simulated hold has no queued movement');
});

test('taps and actions wholly inside countdown or stun cannot trickle into unlocked play', () => {
  const game = host(), peer = game.join();
  game.join();
  const p = game.world.players[0];
  function tapAndPlant() { peer.input('right'); peer.input('right', 'bomb'); peer.input(null); }
  tapAndPlant();
  game.run(10_025);
  p.stun = game.world.time + .01;
  tapAndPlant();
  game.step(17);
  assert.equal(game.world.phase, 'playing');
  assert.deepEqual([p.dir, p.x, game.world.bombs.length], ['down', 50, 0]);
});

test('a rolling bomb publishes the crushed pickup on the contact tick', () => {
  const game = host(), peer = game.join(Wire.VERSION);
  const world = game.world;
  world.map[5].fill(0, 7, 10);
  world.loot.push({ c: 8, r: 5, item: 1, visibleAt: world.time });
  world.bombs.push({ id: world.nextBombId++, owner: null, range: 2, born: world.time,
    end: world.time + 2, c: 7, r: 5, passIds: [], slide: { c: 8, r: 5, dx: 1, dy: 0, f: .45 } });
  peer.input(null, 'bomb');
  game.flush();
  assert.equal(peer.states.at(-1).changes.loot.length, 1);
  peer.states.length = 0;
  game.step(17);
  assert.equal(peer.states.length, 1);
  assert.deepEqual(peer.states[0].changes.loot, []);
  assert.ok(peer.states[0].changes.bombs[0].slide.f > .5);
});

test('stationary bombs use the idle cadence and the blast, terrain opening and recovery publish on their ticks', () => {
  const game = host(), p = game.join();
  p.input(null, 'bomb');
  game.flush();
  assert.equal(p.states.at(-1).changes.bombs.length, 1);
  p.states.length = 0;
  game.run(2_000);
  assert.ok(p.states.length >= 7 && p.states.length <= 8, 'no moving objects during the fuse');
  game.run(3_000);
  const blast = p.states.find(packet => packet.changes?.events?.some(event => event.type === 'blast'));
  const hit = blast.players.find(player => player.id === 1);
  assert.equal(hit.life, 2);
  assert.equal(blast.changes.time, blast.changes.fire[0].born);
  assert.equal(blast.changes.map[1][4], 3, 'a burning bush still blocks movement');
  const open = p.states.find(packet => packet.changes?.map?.[1][4] === 0);
  const opensAt = blast.changes.debris.find(tile => tile.c === 4 && tile.r === 1).opensAt;
  assert.ok(open.changes.time >= opensAt && open.changes.time < opensAt + 1 / 60 + 1e-8);
  for (const deadline of [hit.stun, hit.safe]) {
    const update = p.states.find(packet => packet.changes.time >= deadline);
    assert.ok(update.changes.time < deadline + 1 / 60 + 1e-8, 'recovery boundary reaches clients on the first possible tick');
  }
});

test('a new head stun publishes on impact while another player has a longer stun', () => {
  const game = host();
  const [thrower, target, blastVictim, other] = Array.from({ length: 4 }, () => game.join(Wire.VERSION));
  game.run(10_050);
  const [p1, p2, p3, p4] = game.world.players;
  Object.assign(p1, { glove: 1, dir: 'right' });
  Object.assign(p2, { x: 170, y: 30 });
  Object.assign(p4, { glove: 1, dir: 'right' });
  blastVictim.input(null, 'bomb');
  game.run(2_600);
  assert.equal(p3.life, 2);
  thrower.input(null, 'bomb');
  thrower.input(null, 'bomb');
  game.run(350);
  // Keep a second bomb in flight and publish it the tick before impact.
  // Neither the 30 Hz cadence nor the end of arena motion would send a state yet.
  other.input(null, 'bomb');
  other.input(null, 'bomb');
  game.flush();
  target.states.length = 0;
  game.step(17);
  assert.equal(p2.stunStartedAt, game.world.time);
  assert.ok(p3.stun > p2.stun && p2.stun > game.world.time);
  assert.equal(target.states.length, 1);
  const packet = target.states[0];
  const hit = packet.players.find(player => player.id === p2.id);
  assert.equal(hit.stunStartedAt, packet.changes.time);
  assert.equal(hit.stun, packet.changes.time + .25);

  // Finish on the same tick as the stun, leaving its start equal to the frozen game clock.
  for (const peer of [thrower, blastVictim, other]) peer.socket.emit('close', 4001);
  assert.equal(game.world.result, 'winner');
  target.states.length = 0;
  game.run(1_000);
  assert.equal(game.world.time, hit.stunStartedAt);
  assert.ok(target.states.length >= 3 && target.states.length <= 4, 'the result screen uses the idle cadence');
});

test('after a socket backlog outlasts the flames, only that peer receives each missed blast once', () => {
  const game = host(), healthy = game.join(), delayed = game.join(Wire.VERSION);
  game.run(10_050);
  healthy.input(null, 'bomb');
  delayed.input(null, 'bomb');
  game.flush();
  delayed.socket.bufferedAmount = 32_000;
  const before = delayed.states.length;
  game.run(3_300);
  assert.equal(delayed.states.length, before);
  const waves = healthy.states.find(packet => packet.changes?.fire?.length === 2).changes.fire;
  assert.equal(waves[0].born, waves[1].born);
  assert.notEqual(waves[0].id, waves[1].id);
  assert.ok(healthy.states.every(packet => !packet.missedFire));
  const newcomer = game.join();
  assert.deepEqual(newcomer.states[0].world.fire, []);
  assert.equal(newcomer.states[0].missedFire, undefined);

  delayed.socket.bufferedAmount = 0;
  delayed.input('left');
  game.step(18);
  const baseline = delayed.states[before];
  assert.deepEqual(baseline.world.fire, [], 'expired fire is no longer a hazard');
  assert.deepEqual(baseline.world.events, [], 'the original sound window already expired');
  assert.deepEqual(baseline.missedFire, waves, 'geometry and ids are preserved from both authoritative blasts');
  delayed.socket.bufferedAmount = 32_000;
  delayed.input(null);
  game.run(260);
  const nextRecovery = delayed.states.length;
  delayed.socket.bufferedAmount = 0;
  game.run(260);
  assert.ok(delayed.states[nextRecovery].world);
  assert.equal(delayed.states[nextRecovery].missedFire, undefined);
});

test('recovering peers get currently live fire normally and discard blasts older than the visual replay window', () => {
  const game = host(), live = game.join(Wire.VERSION), stale = game.join();
  game.run(10_050);
  live.input(null, 'bomb');
  game.flush();
  live.socket.bufferedAmount = stale.socket.bufferedAmount = 32_000;
  game.run(2_650);
  live.socket.bufferedAmount = 0;
  live.input('right');
  game.step(18);
  const fresh = live.states.at(-1);
  assert.equal(fresh.world.fire.length, 1);
  assert.equal(fresh.missedFire, undefined, 'a wave still present in the baseline is sent once');
  game.run(1_350);
  stale.socket.bufferedAmount = 0;
  stale.input('left');
  game.step(18);
  assert.deepEqual(stale.states.at(-1).world.fire, []);
  assert.equal(stale.states.at(-1).missedFire, undefined, 'seconds-old hazards do not replay');
});

test('a new round and a reconnect each discard pending fire from the previous view', () => {
  for (const reconnect of [false, true]) {
    const game = host(), peer = game.join(Wire.VERSION);
    peer.input(null, 'bomb');
    game.flush();
    peer.socket.bufferedAmount = 32_000;
    game.run(3_300);
    let baseline;
    if (reconnect) {
      peer.socket.emit('close', 1006);
      baseline = game.join(Wire.VERSION, peer.token).states[0];
      assert.equal(baseline.round, 1);
    } else {
      game.join(); // Practice gives way to a fresh versus countdown.
      peer.socket.bufferedAmount = 0;
      game.run(255);
      baseline = peer.states.find(packet => packet.world && packet.round === 2);
    }
    assert.deepEqual(baseline.world.fire, []);
    assert.equal(baseline.missedFire, undefined);
  }
});
