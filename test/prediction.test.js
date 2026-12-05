'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Sim = require('../game/simulation');
const rules = require('../game/rules.json');

const clientSource = readFileSync(path.join(__dirname, '../public/network.js'), 'utf8');
const FRAME = 1000 / 60;
const WALK_PER_FRAME = 74 / 60;

// Both network directions remain FIFO, even when a delayed batch arrives together.
// Browser input/render, network delivery, and server ticks are distinct clock events.
function arena({ gaps = [], configure = () => {}, remoteDirection = () => null, uplink = 40, downlink = 40, upJitter = [0], downJitter = [0], onStep } = {}) {
  let now = 0, displayTime = 0, tick = 0, round = 1, applied = 0, held = null;
  let lastDown = 0, lastUp = 0, socket, world;
  const queue = [];
  function at(time, fn) {
    queue.push({ time, fn });
    queue.sort((a, b) => a.time - b.time);
  }
  function advance(time) {
    while (queue.length && queue[0].time <= time + 1e-7) {
      const next = queue.shift();
      now = next.time;
      next.fn();
    }
    now = time;
  }
  function reset() {
    world = Sim.createGame(rules);
    const player = Sim.addPlayer(world, 1, 'white');
    // Isolate free running before injecting a wall or bomb for collision tests.
    for (const row of world.map.slice(1, -1)) row.fill(0, 1, -1);
    world.map[11][18] = 2; // Keep the original practice win condition active.
    Object.assign(player, { x: 110, y: 110 });
    configure(world, player);
    held = null;
  }
  reset();
  class Socket {
    static OPEN = 1;
    constructor() { socket = this; this.readyState = 1; }
    send(raw) {
      const msg = JSON.parse(raw);
      if (msg.t !== 'input') return;
      lastUp = Math.max(lastUp, now + uplink + upJitter[(msg.seq - 1) % upJitter.length]);
      at(lastUp, () => {
        if (msg.round !== round || msg.seq <= applied) return;
        applied = msg.seq;
        held = msg.dir;
        if (msg.action) Sim.act(world, 1, msg.action);
      });
    }
    receive(msg) { this.onmessage({ data: JSON.stringify(msg) }); }
  }
  const browser = {
    window: {}, document: { hidden: false }, location: new URL('https://example.test/?g=' + 'a'.repeat(32)), URL,
    crypto: { getRandomValues(array) { return array.fill(7); } },
    sessionStorage: { getItem() { return null; }, setItem() {} }, performance: { now: () => now },
    WebSocket: Socket, structuredClone, BomberSim: Sim, setInterval() {}, clearInterval() {},
  };
  vm.runInNewContext(clientSource, browser);
  const client = new browser.window.ArenaNetwork({ onStep });
  client.connect();
  socket.onopen();
  socket.receive({ t: 'joined', slot: 1, token: 'test' });
  function snapshot() {
    return { t: 'state', round, clock: now + 19000, world: structuredClone(world), seats: [[1, applied, held, uplink + downlink]] };
  }
  socket.receive(snapshot());
  function serverTick() {
    Sim.tick(world, rules, FRAME / 1000, { 1: held, 2: remoteDirection(now) });
    if (tick % 2 === 0) {
      const packet = snapshot();
      let delivery = now + downlink + downJitter[(tick / 2 - 1) % downJitter.length];
      for (const [start, end] of gaps) if (delivery >= start && delivery < end) delivery = end;
      lastDown = Math.max(lastDown, delivery);
      at(lastDown, () => socket.receive(packet));
    }
    at(++tick * FRAME, serverTick);
  }
  at(++tick * FRAME, serverTick);
  const local = () => client.frame().players.find(p => p.id === 1);
  function frames(count, refresh = 60) {
    const result = [];
    while (count-- > 0) {
      displayTime += 1000 / refresh;
      advance(displayTime);
      result.push({ ...local(), ms: now });
    }
    return result;
  }
  return {
    frames, local, client, document: browser.document, receive: packet => socket.receive(packet),
    get world() { return world; },
    resetRound() {
      round++;
      reset();
      Sim.addPlayer(world, 2, 'green');
    },
  };
}

test('a direction press and release before the next frame still signal a step immediately', () => {
  const steps = [];
  const { client, local } = arena({ onStep: (id, dir) => steps.push([id, dir]) });
  client.setDirection('left');
  client.setDirection(null);
  client.setDirection('left');
  client.setDirection(null);
  assert.deepEqual(steps, [[1, 'left'], [1, 'left']]);
  assert.equal(local().x, 110);
  assert.equal(local().walking, false);
});

function setupBootKick(world, player) {
  Object.assign(player, { x: 130, kick: 1 });
  Sim.act(world, 1, 'bomb');
  Object.assign(world.bombs[0], { owner: null, passIds: [], liftable: false });
  player.x = 115;
}

test('a rolling bomb forecast stops on the right tile during a packet gap', () => {
  const sim = arena({ gaps: [[0, 400]], configure(world, player) {
    Sim.act(world, player.id, 'bomb');
    Object.assign(world.bombs[0], {
      moveGrace: true, end: .055, slide: { c: 6, r: 5, dx: 1, dy: 0, f: .4 },
    });
    player.x = 90;
  } });
  sim.frames(7);
  assert.equal(sim.client.latest.at, 0);
  const preview = sim.client.frame().bombs[0];
  const authoritative = sim.world.bombs[0];
  assert.equal(preview.c, 6);
  assert.equal(preview.slide, null);
  assert.ok(Number.isFinite(preview.stoppedAt));
  assert.equal(authoritative.c, preview.c);
  assert.equal(authoritative.slide, null);
  sim.frames(7);
  assert.equal(sim.client.frame().bombs[0].c, 6, 'the forecast does not roll through more tiles while waiting');
  sim.frames(12);
  assert.equal(sim.client.frame().bombs.length, 0, 'the server still decides when the explosion appears');
});

test('walking kicks move and sound before confirmation, then merge without a rewind while the key stays held', t => {
  const sim = arena({ configure: setupBootKick });
  sim.frames(12);
  const sounds = [];
  sim.client.onEvent = event => sounds.push(event);
  sim.client.setDirection('right');
  assert.equal(sounds.length, 1);
  assert.equal(sounds[0].type, 'kick');
  assert.equal(sounds[0].predicted, true);
  let previous = 6, firstMotion;
  for (let frame = 1; frame <= 28; frame++) {
    sim.frames(1);
    const b = sim.client.frame().bombs[0];
    const x = b.c + (b.slide?.f || 0);
    if (x > 6 && firstMotion == null) firstMotion = frame * FRAME;
    if (frame === 1) {
      assert.ok(x > 6);
      assert.ok(!sim.world.bombs[0].slide, 'the server has not received the direction');
      assert.ok(!sim.client.latest.world.bombs[0].slide, 'the last authoritative sample stays immutable');
    }
    assert.ok(x >= previous - 1e-8, `slide moved backwards from ${previous} to ${x}`);
    previous = x;
  }
  assert.ok(sim.local().x > 120, 'held movement can follow the kicked bomb');
  assert.equal(sounds.filter(e => e.type === 'kick').length, 1);
  assert.ok(sim.world.bombs[0].c > 6, 'the shared physics confirmed the kick');
  t.diagnostic('80 ms RTT: first visible slide in ' + firstMotion.toFixed(1) + ' ms, sound at contact');
});

test('the local bomber follows its own predicted kick as soon as the rolling bomb frees the first tile', t => {
  const sim = arena({ uplink: 75, downlink: 75, configure: setupBootKick });
  const start = sim.frames(12).at(-1);
  sim.client.setDirection('right');
  const views = sim.frames(12);
  const resumed = views.find(p => p.x > start.x + .25);
  assert.ok(resumed && resumed.ms - start.ms <= 165, 'the avatar follows the roll without an extra round trip');
  assert.ok(views.slice(9).every((p, i) => p.x > views[i + 8].x), 'following the roll is continuous before the next bomb update');
  assert.ok(sim.client.latest.world.bombs[0].c === 6, 'the newest snapshot still occupies the starting bomb tile');
  t.diagnostic('Movement resumed after ' + Math.round(resumed.ms - start.ms) + ' ms at 150 ms RTT');
});

test('a rejected walking kick returns to its source without crossing an occupied tile or repeating its cue', () => {
  const sim = arena({ configure: setupBootKick });
  sim.frames(12);
  // The server has a newly occupied destination that the client has yet to see.
  sim.world.players.push({ ...sim.world.players[0], id: 2, x: 150, color: 'green' });
  const sounds = [];
  sim.client.onEvent = e => sounds.push(e);
  sim.client.setDirection('right');
  sim.frames(1);
  assert.ok(sim.client.frame().bombs[0].slide?.f > 0);
  sim.frames(12);
  assert.ok(!sim.world.bombs[0].slide);
  assert.ok(!sim.client.frame().bombs[0].slide);
  assert.equal(sim.client.frame().bombs[0].c, 6);
  assert.equal(sim.local().x, 115);
  assert.equal(sounds.filter(e => e.type === 'kick').length, 1);
  sim.client.setDirection(null);
  sim.client.setDirection('right');
  sim.frames(5);
  assert.ok(!sim.client.frame().bombs[0].slide, 'known blocked destinations get no provisional motion');
  assert.equal(sounds.length, 1);
});

test('planting, stepping into the next tile and reversing immediately kicks your own bomb', () => {
  const sim = arena({ configure(world, player) { player.kick = 1; } });
  sim.frames(12);
  const sounds = [];
  sim.client.onEvent = event => sounds.push(event);
  sim.client.action('bomb');
  sim.client.setDirection('right');
  sim.frames(9);
  assert.ok(sim.local().x >= 120 && sim.local().x < 125, 'center is across the tile edge but the body still overlaps');
  sim.client.setDirection('left');
  sim.frames(1);
  const preview = sim.client.frame().bombs[0];
  assert.equal(preview.owner, 1);
  assert.equal(preview.slide?.dx, -1);
  assert.ok(preview.slide.f > 0);
  assert.ok(!sim.world.bombs[0].slide, 'reversal is still on its way to the server');
  sim.frames(16);
  assert.ok(sim.world.bombs[0].c < 5 || sim.world.bombs[0].slide?.dx === -1);
  assert.deepEqual(sounds.map(e => [e.type, e.predicted]), [['plant', true], ['kick', true]]);
});

test('opponents bridge irregular 80–130 ms gaps without catch-up jumps or speculative actions', t => {
  const gaps = [[450, 550], [700, 820], [1000, 1110], [1380, 1510], [1650, 1730], [1940, 2060]];
  for (const direction of ['straight', 'reverse']) {
    const sim = arena({ gaps,
      configure(world, actor) { world.players.push({ ...actor, id: 2, color: 'green' }); },
      remoteDirection: ms => direction === 'straight' || ms < 450 || (ms > 705 && ms < 1000) ? 'right' : 'left' });
    let previous, stalls = 0, largest = 0;
    const lags = [];
    for (let frame = 0; frame < 130; frame++) {
      sim.frames(1);
      const view = sim.client.frame(), remote = view.players[1];
      assert.equal(view.bombs.length, 0);
      assert.equal(remote.action, null);
      if (frame > 19) {
        lags.push((sim.world.players[1].x - remote.x) * 1000 / 74);
        if (previous) {
          const step = Math.hypot(remote.x - previous.x, remote.y - previous.y);
          if (step < .05) stalls++;
          largest = Math.max(largest, step);
        }
        previous = remote;
      }
    }
    const median = lags.sort((a, b) => a - b)[Math.floor(lags.length / 2)];
    assert.ok(largest < 2, 'delivery bursts and hidden reversals remain below two pixels per 60 Hz frame');
    if (direction === 'straight') {
      assert.ok(stalls <= 2, 'brief delivery gaps seldom exhaust the opponent forecast');
      assert.ok(median > 20 && median < 85, 'steady motion stays close to the server clock');
    }
    t.diagnostic(`${direction}: ${stalls} still frames and ${largest.toFixed(2)} px maximum step`);
  }
});

test('a moving opponent renders close to the server clock without crossing walls or running away during a gap', t => {
  function configure(world, actor) {
    world.players.push({ ...actor, id: 2, color: 'green' });
    world.map[5][9] = 1;
  }
  const sim = arena({ configure, remoteDirection: () => 'right', gaps: [[490, 900]] });
  const remoteX = () => sim.client.frame().players.find(p => p.id === 2).x;
  const delays = [];
  for (let i = 0; i < 27; i++) {
    sim.frames(1);
    if (i >= 10) delays.push(1000 * (sim.world.players[1].x - remoteX()) / 74);
  }
  delays.sort((a, b) => a - b);
  const median = delays[Math.floor(delays.length / 2)];
  t.diagnostic('median visible remote movement delay on a 40 ms downlink: ' + median.toFixed(1) + ' ms');
  assert.ok(median > 20 && median < 75, 'healthy connections add less than a full 30 Hz update of interpolation delay');
  sim.frames(10);
  const heldX = remoteX();
  sim.frames(10);
  assert.equal(remoteX(), heldX, 'remote prediction is bounded while the server is silent');
  for (let i = 0; i < 64; i++) {
    sim.frames(1);
    const shown = sim.client.frame().players.find(p => p.id === 2);
    assert.ok(Sim.canEnter(sim.world, shown, shown.x, shown.y), 'the predicted opponent stays outside the wall');
  }
});

test('turns, release and restart respond locally while ordered snapshots are paused', t => {
  const sim = arena({ gaps: [[300, 750]], uplink: 55, downlink: 35 });
  sim.frames(6);
  sim.client.setDirection('right');
  sim.frames(22);
  const turn = sim.local();
  sim.client.setDirection('down');
  const afterTurn = sim.frames(6);
  const stop = afterTurn.at(-1);
  sim.client.setDirection(null);
  const afterStop = sim.frames(5);
  const restart = afterStop.at(-1);
  sim.client.setDirection('left');
  const afterRestart = sim.frames(4);
  const afterBatch = sim.frames(10);
  sim.client.setDirection(null);
  const settled = sim.frames(30).at(-1);
  const drop = stop.y - turn.y;
  const drift = Math.hypot(restart.x - stop.x, restart.y - stop.y);
  t.diagnostic(`during gap: 100 ms turn traveled ${drop.toFixed(2)} px; release drift ${drift.toFixed(2)} px; 4-frame restart traveled ${(restart.x - afterRestart.at(-1).x).toFixed(2)} px`);
  assert.ok(afterTurn[0].y > turn.y + .5 && Math.abs(drop - 6 * WALK_PER_FRAME) < 2);
  assert.ok(Math.abs(stop.x - turn.x) < 1, 'turn does not keep running along the old axis');
  assert.ok(drift < 1, 'release stops within one display pixel');
  assert.ok(afterRestart[0].x < restart.x - .5 && restart.x - afterRestart.at(-1).x > 3);
  assert.ok(afterBatch.at(-1).x < afterRestart.at(-1).x, 'held input survives the arrival burst');
  assert.ok(Math.hypot(settled.x - sim.world.players[0].x, settled.y - sim.world.players[0].y) < 1,
    'after all inputs have arrived, the local player converges to authority');
});

test('ordinary integer raster repeats at 120 Hz differ from stalled movement', t => {
  const sim = arena();
  sim.frames(6);
  sim.client.setDirection('right');
  const trace = sim.frames(60, 120);
  const motion = travel(trace);
  t.diagnostic(`120 Hz: traveled ${motion.distance.toFixed(2)} px; longest subpixel stall ${motion.maxStill} frames; ${motion.rasterStill} repeated raster frames`);
  assert.ok(motion.rasterStill > 0, 'a subpixel display step can map to the same pixel');
  assert.ok(motion.maxStill <= 1, 'free running does not stop for multiple display frames');
  assert.ok(Math.abs(motion.distance - 59 * 74 / 120) < 2);
});

test('with jitter in both directions, turns follow input and stopping converges to authority', () => {
  const sim = arena({ upJitter: [20, -15, 30, -10], downJitter: [17, -20, 30, -10, 5] });
  sim.frames(8);
  for (const [dir, axis, sign] of [['right', 'x', 1], ['down', 'y', 1], ['left', 'x', -1]]) {
    const origin = sim.local()[axis];
    sim.client.setDirection(dir);
    const path = sim.frames(20);
    assert.ok((path[0][axis] - origin) * sign > .45, 'responds within one display frame');
    assert.ok((path.at(-1)[axis] - origin) * sign > 17, 'sustains the new direction as older inputs are acknowledged');
  }
  sim.client.setDirection(null);
  const stopped = sim.frames(45).at(-1);
  const server = sim.world.players[0];
  const physics = sim.client.projectLocal(sim.client.latest, stopped.ms);
  assert.deepEqual([physics.x, physics.y], [server.x, server.y]);
  assert.ok(Math.hypot(stopped.x - server.x, stopped.y - server.y) <= 3);
  assert.equal(stopped.walking, false);
});

// 150 ms RTT, asymmetric command delivery, snapshots occasionally delayed an
// additional 150 ms. At release the rendered pose still contains a correction.
function releaseWithJitter({ shift = 0, upJitter = [35, -20], heldFrames = 18 } = {}) {
  const sim = arena({ uplink: 65, downlink: 85, upJitter, downJitter: [5, 150, -50, 20, -60],
    configure(_world, player) { player.x += shift; } });
  sim.frames(12);
  sim.client.setDirection('right');
  const released = sim.frames(heldFrames).at(-1);
  sim.client.setDirection(null);
  return { sim, released };
}

test('release stops on the displayed frame through jitter, acknowledgement, and 750 ms of idle time', t => {
  const { sim, released } = releaseWithJitter();
  const unsmoothed = sim.client.projectLocal(sim.client.latest, released.ms);
  assert.ok(Math.abs(unsmoothed.x - released.x) > 1, 'release occurs with a visible correction already in progress');
  assert.equal(sim.local().walking, false, 'the character switches to idle on the release event itself');
  const seq = sim.client.seq;
  let acknowledgedAt;
  const held = sim.frames(1);
  for (let n = 0; n < 100; n++) {
    const [p] = sim.frames(1);
    held.push(p);
    if (sim.client.latest.ack >= seq) acknowledgedAt ??= p.ms;
    if (acknowledgedAt && p.ms - acknowledgedAt >= 750) break;
  }
  assert.ok(acknowledgedAt && held.at(-1).ms - acknowledgedAt >= 750);
  assert.ok(held.every(p => !p.walking && !p.moving && p.x === released.x && p.y === released.y));
  const authoritative = sim.world.players[0];
  const physics = sim.client.projectLocal(sim.client.latest, held.at(-1).ms);
  assert.deepEqual([physics.x, physics.y], [authoritative.x, authoritative.y]);
  t.diagnostic(`release drift: 0 px through ${Math.round(held.at(-1).ms - released.ms)} ms; visual offset ${(released.x - physics.x).toFixed(2)} px`);
  sim.client.setDirection('down');
  assert.equal(sim.local().x, released.x, 'repress starts at the visible resting position');
  const resumed = sim.frames(30);
  assert.ok(resumed[0].y > released.y + .6 && resumed.at(-1).y > released.y + 30);
  assert.ok(Math.abs(resumed.at(-1).x - authoritative.x) < .2, 'the visual correction retires during motion');
});

for (const [name, options] of [['tile boundary', { shift: 10 }], ['late release uplink', { upJitter: [0, 140], heldFrames: 25 }]]) {
  test(`a genuine ${name} discrepancy corrects exactly once without idle drift`, t => {
    const { sim, released } = releaseWithJitter(options);
    const frames = sim.frames(80), server = sim.world.players[0];
    const distinct = new Set([released.x, ...frames.map(p => p.x)]);
    assert.deepEqual([...distinct], [released.x, server.x]);
    assert.ok(frames.every(p => !p.walking && !p.moving));
    if (name === 'tile boundary') {
      assert.ok(Math.abs(released.x - server.x) < 3 && Math.floor(released.x / Sim.TILE_SIZE) !== Math.floor(server.x / Sim.TILE_SIZE));
    } else assert.ok(Math.abs(released.x - server.x) > 8);
    t.diagnostic(`one authoritative correction of ${Math.abs(released.x - server.x).toFixed(2)} px`);
  });
}

test('a new obstacle invalidates a nearby resting pose and a hit restores exact authority', () => {
  for (const reason of ['obstacle', 'hit']) {
    const { sim, released } = releaseWithJitter({ shift: 5 });
    sim.frames(60);
    const player = sim.world.players[0];
    assert.equal(sim.local().x, released.x);
    assert.ok(Math.abs(player.x - released.x) > 2);
    if (reason === 'obstacle') {
      sim.world.map[5][7] = 1;
      assert.ok(!Sim.canEnter(sim.world, player, released.x, released.y));
    } else {
      player.life--;
      player.stun = sim.world.time + 1.15;
    }
    sim.frames(24);
    assert.equal(sim.local().x, player.x);
    assert.equal(sim.local().life, player.life);
    assert.equal(sim.local().stun, player.stun);
  }
});

test('a rapid release, reverse and second release stay responsive before the first stop acknowledgement', () => {
  const { sim, released } = releaseWithJitter({ upJitter: [35, -20, 115, 0] });
  const firstStop = sim.client.seq;
  assert.ok(sim.frames(2).every(p => p.x === released.x && !p.walking));
  assert.ok(sim.client.latest.ack < firstStop);
  sim.client.setDirection('left');
  assert.equal(sim.local().x, released.x);
  const reversed = sim.frames(3);
  assert.ok(reversed[0].x < released.x - .6 && reversed.every(p => p.walking && p.dir === 'left'));
  sim.client.setDirection(null);
  const secondStop = reversed.at(-1);
  assert.ok(sim.frames(70).every(p => p.x === secondStop.x && p.y === secondStop.y && !p.walking));
  assert.deepEqual([sim.client.latest.world.players[0].x, sim.client.latest.world.players[0].y],
    [sim.world.players[0].x, sim.world.players[0].y]);
});

test('a bomb pressed immediately after releasing appears and sounds before the server receives it', () => {
  const { sim } = releaseWithJitter();
  const events = [];
  sim.client.onEvent = e => events.push(e);
  sim.client.action('bomb');
  const initial = sim.client.frame();
  assert.equal(initial.bombs.length, 1);
  assert.equal(sim.world.bombs.length, 0);
  assert.equal(events.filter(e => e.type === 'plant' && e.predicted).length, 1);
  sim.frames(40);
  assert.equal(sim.client.latest.world.bombs.length, 1);
  assert.equal(events.filter(e => e.type === 'plant').length, 1);
});

test('a recent recovered blast sounds once in event order; stale, hidden and previous-round cues stay silent', () => {
  const sim = arena();
  sim.frames(130);
  const sounds = [], flashes = [];
  sim.client.onEvent = e => sounds.push(e.id);
  sim.client.onFire = waves => flashes.push(waves.map(w => w.id));
  const { clock, world, seats } = sim.client.latest;
  const wave = (id, age) => ({ id, born: world.time - age, tiles: [{ c: 2, r: 1 }], origins: [] });
  const recent = wave(3, .85), normal = wave(4, .1);
  const events = [
    { id: 2, type: 'plant', time: world.time },
    { id: 4, type: 'blast', time: normal.born },
    { id: 5, type: 'ko', time: world.time },
  ];
  const send = (missedFire, list = [], round = 1) => sim.receive({ t: 'state', clock, round, seats, missedFire,
    world: { ...world, fire: [], events: list } });
  send([wave(1, 1.5), recent, normal], events);
  assert.deepEqual(sounds, [2, 3, 4, 5], 'a recovered expired event fits between plant and KO, and a live echo deduplicates');
  assert.deepEqual(Array.from(flashes.at(-1)), [1, 3, 4], 'recovery geometry is delivered to the renderer');
  send([recent, normal], events);
  const visiblePackets = flashes.length;
  sim.document.hidden = true;
  send([wave(6, .8)]);
  assert.equal(flashes.length, visiblePackets);
  sim.document.hidden = false;
  send([wave(6, .8)]);
  assert.equal(flashes.length, visiblePackets + 1);
  send([wave(7, .1)], [], 2);
  assert.deepEqual(Array.from(flashes.at(-1)), []);
  assert.deepEqual(sounds, [2, 3, 4, 5]);
});

test('a recovery that resets movement prediction still sounds every recent chain wave exactly once', () => {
  const sim = arena();
  sim.frames(20);
  const prev = sim.client.latest;
  const sounds = [];
  sim.client.onEvent = event => sounds.push(event.id);
  // Idle cadence plus a blocked socket can put 1.25 s between snapshots,
  // even when several waves in the recovery baseline are less than 1 s old.
  const time = prev.world.time + 1.25;
  const wave = (id, age) => ({ id, born: time - age, tiles: [{ c: id, r: 1 }], origins: [] });
  const missedFire = [wave(1, 1.12), wave(2, .92), wave(3, .92), wave(4, .58)];
  const packet = { t: 'state', round: sim.client.round, clock: prev.clock + 1250, seats: prev.seats, missedFire,
    world: { ...prev.world, time, fire: [], nextEventId: 5, events: [{ id: 4, type: 'blast', time: time - .58 }] } };
  sim.client.accept(packet, prev.at + 1250);
  sim.client.accept(packet, prev.at + 1260);
  assert.deepEqual(sounds, [2, 3, 4]);
});

for (const obstacle of ['wall', 'bomb']) {
  test(`local running respects the footprint of a ${obstacle} throughout delayed updates`, () => {
    const sim = arena({ gaps: [[350, 800]], configure(world, player) {
      if (obstacle === 'wall') world.map[5][8] = 1;
      else {
        player.x = 170;
        Sim.act(world, 1, 'bomb');
        player.x = 110;
      }
    } });
    sim.frames(5);
    sim.client.setDirection('right');
    const trace = sim.frames(75);
    // Column 8 starts at x=160 and the avatar has a five-pixel half-width.
    assert.ok(trace.every(p => p.x <= 155.03), 'the displayed player never penetrates the obstacle');
    assert.ok(trace.at(-1).x > 153 && Math.abs(trace.at(-1).x - sim.world.players[0].x) < 1);
  });
}

test('holding into a wall keeps the displayed position still and the walk cycle continuous', () => {
  const rate = 90;
  const session = arena({
    uplink: 47, downlink: 54, downJitter: [0, 14, 7, 39, 0, 19],
    configure(world, player) { player.x = 109.6; world.map[5][8] = 1; },
  });
  session.frames(8, rate);
  session.client.setDirection('right');
  session.frames(rate, rate);
  const blocked = session.frames(rate, rate);
  const authority = session.world.players[0];
  assert.ok(blocked.every(p => p.x === authority.x && p.y === authority.y && p.walking && !p.moving));
  assert.ok(blocked.slice(1).every((p, i) => Math.abs(p.walk - blocked[i].walk - 1 / rate) < 1e-6));
  session.world.map[5][8] = 0;
  const resumed = session.frames(rate / 4, rate).at(-1);
  assert.ok(resumed.x > blocked.at(-1).x + 4 && resumed.moving);
});

test('authority-reported stun stops a held direction until recovery; a new round starts at spawn', () => {
  const sim = arena();
  sim.frames(5);
  sim.client.setDirection('right');
  sim.frames(14);
  const player = sim.world.players[0];
  const c = Math.floor(player.x / 20), r = Math.floor(player.y / 20);
  sim.world.fire.push({ born: sim.world.time, tiles: [c, c + 1].map(col => ({ c: col, r, kind: 'center', angle: 0 })), origins: [] });
  sim.frames(8); // The damage state has crossed the downlink.
  const stopped = sim.local();
  assert.equal(stopped.life, 2);
  assert.ok(sim.frames(40).every(p => !p.walking && Math.abs(p.x - stopped.x) < .5));
  assert.ok(sim.frames(36).at(-1).x > stopped.x + 4, 'held motion resumes once the stun ends');
  sim.resetRound();
  const fresh = sim.frames(12).at(-1);
  const spawn = sim.world.players[0];
  assert.equal(sim.world.phase, 'countdown');
  assert.deepEqual([fresh.x, fresh.y, fresh.life], [spawn.x, spawn.y, 3]);
  assert.ok(sim.frames(5).every(p => p.x === spawn.x && p.y === spawn.y && !p.walking),
    'old motion cannot bleed into the new round');
});

for (const kind of ['throw', 'punch']) {
  test(`a predicted ${kind} animates from input through acknowledgement and defers landing stun to the server`, () => {
    function configure(world, actor) {
      const target = Sim.addPlayer(world, 2, 'green');
      world.phase = 'playing';
      world.startsAt = null;
      const source = kind === 'punch' ? 6 : 5;
      const destination = source + (kind === 'punch' ? 3 : 6);
      world.map[5][source] = world.map[5][destination] = 0;
      Object.assign(actor, { x: source * 20 + 10, y: 110, dir: 'right', glove: 1, punch: 1 });
      Object.assign(target, { x: destination * 20 + 10, y: 110 });
      Sim.act(world, actor.id, 'bomb');
      actor.x = 110;
    }
    for (const delayAck of [false, true]) {
      const sim = arena({ configure, uplink: 90, downlink: 70, gaps: delayAck ? [[210, 850]] : [] });
      sim.frames(8);
      const sounds = [];
      sim.client.onEvent = event => sounds.push(event);
      const terrain = sim.client.frame().map;
      sim.client.action(kind === 'throw' ? 'bomb' : 'punch');
      const first = sim.client.frame();
      assert.equal(first.map, terrain, 'action feedback reuses the current terrain');
      assert.ok(sounds.some(event => event.type === kind && event.predicted));
      let previousAge = first.bombs[0].air.age;
      let grounded = false;
      for (let frame = 1; frame <= 49; frame++) {
        sim.frames(1);
        const view = sim.client.frame();
        const bomb = view.bombs[0], target = view.players.find(p => p.id === 2);
        if (!bomb.air) {
          assert.ok(target.stun > view.time, 'the server reports the impact together with the landing');
          assert.equal(target.life, 3);
          grounded = true;
          break;
        }
        if (frame <= 5) {
          assert.ok(Math.abs(bomb.air.age - frame / 60) < 1e-6, 'flight advances before the input reaches authority');
          assert.ok(!sim.world.bombs[0].air, 'prediction does not mutate the authority');
        }
        assert.ok(bomb.air.age >= previousAge - 1e-6, 'the first acknowledgement does not rewind the flight');
        assert.equal(target.stun, 0, 'speculative flight does not apply landing effects');
        if (delayAck && frame === 26) assert.equal(bomb.air.age, bomb.air.duration);
        previousAge = bomb.air.age;
      }
      assert.ok(grounded);
      assert.equal(sounds.filter(event => event.type === kind).length, 1, 'confirmation does not repeat the local sound');
    }
  });
}

test('an acknowledged throw animates two solid-terrain hops through a snapshot gap', t => {
  const sim = arena({ gaps: [[400, 850]], uplink: 50, downlink: 50, configure(world, actor) {
    Object.assign(actor, { glove: 1, dir: 'right' });
    world.map[5][11] = 1;
    world.map[5][12] = 2;
    Sim.act(world, actor.id, 'bomb');
  } });
  sim.frames(8);
  sim.client.action('bomb');
  let samplesInHops = 0;
  let previousX = 5;
  for (let i = 0; i < 48; i++) {
    sim.frames(1);
    const view = sim.client.frame();
    const bomb = view.bombs[0];
    const air = bomb.air;
    const x = air ? air.c + (air.toC - air.c) * air.age / air.duration : bomb.c;
    assert.ok(x >= previousX - .01, 'flight must not move backwards at confirmation');
    previousX = x;
    if (sim.client.latest.at < 400 && air?.laps > 0 && air.age > 0 && air.age < air.duration) {
      samplesInHops++;
      assert.equal(sim.client.latest.world.bombs[0].air.laps, 0);
      assert.equal(bomb.end, sim.client.latest.world.bombs[0].end, 'display prediction cannot change a fuse');
    }
  }
  t.diagnostic(samplesInHops + ' moving bounce frames while snapshots were held back');
  assert.ok(samplesInHops >= 10);
  assert.equal(sim.client.frame().bombs[0].c, 13);
  assert.equal(sim.client.frame().bombs[0].air, null);
});

test('a turn, release and throw in one display frame uses the facing at the instant of the throw', () => {
  const sim = arena({ configure(world, actor) {
    Object.assign(actor, { glove: 1, dir: 'left' });
    Sim.act(world, actor.id, 'bomb');
  } });
  sim.frames(8);
  sim.client.setDirection('right');
  sim.client.setDirection(null);
  sim.client.action('bomb');
  // Even a later turn with an identical timestamp must not rewrite that throw.
  sim.client.setDirection('left');
  const bomb = sim.client.frame().bombs[0];
  assert.equal(bomb.air.dx, 1);
  assert.equal(bomb.air.toC, 11);
  assert.ok(!sim.world.bombs[0].air);
});

test('bomb visual prediction stops at uncertain landings and bounds its forecast without updates', () => {
  const map = [[1, 1, 1, 1, 1, 1]];
  const air = { c: 0, r: 0, toC: 1, toR: 0, dx: 1, dy: 0, age: .1, duration: .36, height: 19, laps: 0, kind: 'throw' };
  const stale = Sim.predictAir(map, air, 1.2);
  assert.deepEqual([stale.laps, stale.c, stale.toC, stale.age], [2, 2, 3, .12]);
  for (const terrain of [0, 3]) {
    map[0][1] = terrain;
    const pending = Sim.predictAir(map, air, .60);
    assert.deepEqual([pending.laps, pending.age], [0, .36], 'open or burning tile waits for authoritative landing');
  }
  assert.equal(air.age, .1);
});

test('confirmed long-running throws keep their axis across a seam and forecast only two hops per snapshot', () => {
  for (const [dx, dy, extraLaps] of [[1, 0, 0], [0, -1, 80]]) {
    const sim = arena({ gaps: [[0, 600]], configure(world, actor) {
      const rows = world.map.length, cols = world.map[0].length;
      const c = dx ? cols - 1 : 5, r = dx ? 5 : 0;
      Sim.act(world, actor.id, 'bomb');
      // Three blocked cells span the seam. Other lanes are open.
      world.map[dx ? r : rows - 2][dx ? 1 : c] = 2;
      world.map[dx ? r : rows - 3][dx ? 2 : c] = 1;
      world.bombs[0].air = { kind: 'throw', c, r, toC: c + dx, toR: r + dy, dx, dy,
        age: .085, duration: .12, height: 10, laps: Math.max(rows, cols) + extraLaps };
    } });
    const authority = sim.client.latest.world, original = authority.bombs[0].air;
    const [seamC, seamR] = dx ? [0, original.r] : [original.c, authority.map.length - 1];
    function expectHop(count) {
      const air = sim.client.frame().bombs[0].air;
      const c = seamC + (count - 1) * dx, r = seamR + (count - 1) * dy;
      assert.deepEqual([air.laps, air.c, air.r, air.toC, air.toR, air.dx, air.dy],
        [original.laps + count, c, r, c + dx, r + dy, dx, dy]);
      return air.age;
    }
    sim.frames(4);
    assert.ok(Math.abs(expectHop(1) - (.085 + 4 / 60 - .12)) < 1e-6);
    sim.frames(8);
    assert.ok(Math.abs(expectHop(2) - (.085 + 12 / 60 - .24)) < 1e-6);
    sim.frames(14);
    assert.equal(expectHop(2), .12, 'a long packet gap cannot add a third speculative hop');
    assert.equal(sim.client.latest.world, authority);
    assert.equal(original.age, .085, 'the accepted arc stays immutable');
    const sample = sim.client.latest;
    const confirmed = { ...sim.client.frame().bombs[0].air, age: .085 };
    sim.receive({ t: 'state', round: sim.client.round, clock: sample.clock + 26 * FRAME, seats: sample.seats,
      world: { ...authority, time: 26 / 60, bombs: [{ ...authority.bombs[0], air: confirmed }] } });
    sim.frames(4);
    assert.ok(expectHop(3) > 0, 'a fresh authoritative arc allows prediction to continue');

    const punch = Sim.predictAir(authority.map, { ...original, kind: 'punch' }, .9);
    assert.deepEqual([punch.laps, punch.age], [original.laps, .12], 'punch waits for its fallback landing');
    for (const tile of [0, 3]) {
      const map = authority.map.map(row => row.slice());
      map[seamR][seamC] = tile;
      const waiting = Sim.predictAir(map, original, .9);
      assert.deepEqual([waiting.c, waiting.r, waiting.laps, waiting.age],
        [original.c, original.r, original.laps, .12], 'open and burning tiles wait for authority');
    }
  }
});

function travel(trace) {
  const distances = trace.slice(1).map((p, i) => p.x - trace[i].x);
  let still = 0, maxStill = 0;
  for (const d of distances) {
    still = Math.abs(d) < .05 ? still + 1 : 0;
    maxStill = Math.max(maxStill, still);
  }
  return {
    distance: trace.at(-1).x - trace[0].x, maxStill, largest: Math.max(...distances), smallest: Math.min(...distances),
    rasterStill: trace.slice(1).filter((p, i) => Math.round(p.x) === Math.round(trace[i].x)).length,
  };
}

for (const pause of [240, 400]) {
  test(`local running continues through a ${pause} ms snapshot gap and its delivery burst`, t => {
    const sim = arena({ gaps: [[600, 600 + pause]] });
    sim.frames(8);
    const start = sim.local();
    sim.client.setDirection('right');
    const first = sim.frames(1)[0];
    assert.ok(first.x > start.x + .5, 'local input moves on the next frame, before it reaches the authority');
    const trace = [first, ...sim.frames(66)];
    const motion = travel(trace.filter(p => p.ms >= 585 && p.ms <= 600 + pause + 60));
    t.diagnostic(`gap ${pause} ms: longest subpixel stall ${motion.maxStill} frames; maximum single frame ${motion.largest.toFixed(2)} px; ${motion.rasterStill} repeated raster frames`);
    assert.ok(motion.maxStill <= 1, 'a held direction must keep advancing between update packets');
    assert.ok(motion.smallest >= -.1 && motion.largest < WALK_PER_FRAME * 3, 'batched states must not reverse or teleport the local player');
    assert.ok(Math.abs(trace.at(-1).x - start.x - 67 * WALK_PER_FRAME) < 3, 'local distance stays within a few pixels of the full-speed run');
  });
}

function setupRemoteBootKick(world, spectator) {
  const kicker = { ...spectator, id: 2, color: 'blue', x: 130, y: 110, kick: 1 };
  world.players.push(kicker);
  Object.assign(spectator, { x: 30, y: 30 });
  Sim.act(world, kicker.id, 'bomb');
  Object.assign(world.bombs[0], { owner: null, passIds: [], liftable: false });
  kicker.x = 115;
}

function traceBombRoll(sim, frames) {
  const trace = [];
  for (let i = 0; i < frames; i++) {
    sim.frames(1);
    const bomb = sim.client.frame().bombs[0];
    // The ground sprite is one tile wide. This is the actual rounded left
    // edge used by ArenaRenderer, including confirmed and predicted slides.
    const x = Math.round(Sim.TILE_SIZE * (bomb.c + (bomb.slide?.dx || 0) * (bomb.slide?.f || 0)));
    trace.push({ x, snapshotAt: sim.client.latest.at, rolling: Boolean(bomb.slide) });
  }
  return trace;
}

function assertContinuousRoll(t, trace) {
  let still = 0, longest = 0, repeated = 0, largest = 0;
  for (let i = 1; i < trace.length; i++) {
    const distance = trace[i].x - trace[i - 1].x;
    assert.ok(distance >= 0, 'confirming an unobstructed rightward roll cannot rewind its sprite');
    still = distance === 0 ? still + 1 : 0;
    if (still) repeated++;
    longest = Math.max(longest, still);
    largest = Math.max(largest, distance);
  }
  t.diagnostic(repeated + ' repeated raster frames, longest hold ' + longest + ' frames, largest step ' + largest + ' px');
  assert.ok(longest <= 1, 'clear-lane motion cannot freeze at each tile boundary');
  assert.ok(largest <= 5, 'a delivery burst cannot jump more than about two 60 Hz steps');
}

const rollingDownJitter = [0, 50, 15, 0, 90, 55, 25, 0, 110, 70, 40, 0];
for (const [delivery, downJitter] of [['steady', [0]], ['uneven', rollingDownJitter]]) {
  test('a confirmed remote kick rolls continuously across multiple cells with ' + delivery + ' delivery', t => {
    const sim = arena({ configure: setupRemoteBootKick, remoteDirection: ms => ms <= 50 ? 'right' : null, downJitter });
    sim.frames(12);
    const trace = traceBombRoll(sim, 76);
    assert.ok(trace.at(-1).x - trace[0].x > 155, 'the roll crosses at least seven complete tiles');
    if (delivery === 'uneven') {
      const times = [...new Set(trace.map(frame => frame.snapshotAt))];
      const gaps = times.slice(1).map((ms, i) => ms - times[i]);
      assert.ok(gaps.some(gap => gap > 80 && gap < 90) && gaps.some(gap => gap > 140 && gap < 150));
    }
    assertContinuousRoll(t, trace);
  });
}

test('a local kick starts on the next frame and continues through its 240 ms RTT acknowledgement', t => {
  const sim = arena({ configure: setupBootKick, uplink: 120, downlink: 120 });
  sim.frames(15);
  const sounds = [];
  sim.client.onEvent = event => sounds.push(event.type);
  sim.client.setDirection('right');
  const [first] = traceBombRoll(sim, 1);
  assert.ok(first.x > 120 && !sim.world.bombs[0].slide, 'the bomb moves before the input reaches the server');
  const trace = [first, ...traceBombRoll(sim, 32)];
  assert.deepEqual(sounds, ['kick']);
  assertContinuousRoll(t, trace);
  assert.ok(sim.client.latest.world.bombs[0].slide && trace.at(-1).x > 168);
});

test('a rolling bomb stops on the last clear tile when a player enters its lane', () => {
  const sim = arena({ configure: setupRemoteBootKick, remoteDirection: ms => ms <= 50 ? 'right' : null,
    downJitter: rollingDownJitter });
  sim.frames(30);
  assert.ok(sim.world.bombs[0].slide && sim.world.bombs[0].c < 11);
  // Occupy tile 12 after the roll is underway. Its occupancy reaches the
  // client before the bomb needs to decide whether it can enter that tile.
  sim.world.players.push({ ...sim.world.players[1], id: 3, x: 250, y: 110 });
  const trace = traceBombRoll(sim, 68);
  assert.ok(trace.every(frame => frame.x <= 220), 'the bomb must never advance past the center of tile 11');
  assert.equal(sim.world.bombs[0].c, 11);
  assert.equal(sim.world.bombs[0].slide, null);
  assert.ok(trace.slice(-12).every(frame => frame.x === 220 && !frame.rolling));
});
