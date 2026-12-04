'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const Wire = require('../public/wire');
const Sim = require('../game/simulation');
const rules = require('../game/rules.json');

const seats = [[1, 711, 'right', 4], [2, 12, null, 102], [3, 2, 'left', null], [4, 0, null, 0]];
const base = { t: 'state', round: 152, clock: 100200.000000123, changes: { time: 435.500000000012 },
  seats, players: [], removed: [] };

test('a four-bomb chain preserves every flame tile and orientation within one small packet', t => {
  const game = Sim.createGame(rules);
  const p = Sim.addPlayer(game, 1, 'white');
  for (const row of game.map.slice(1, -1)) row.fill(0, 1, -1);
  p.capacity = 4;
  p.range = 6;
  p.y = 130;
  for (const c of [3, 7, 11, 15]) {
    p.x = c * 20 + 10;
    Sim.act(game, 1, 'bomb');
  }
  game.bombs[0].end = game.time;
  Sim.tick(game, rules, 1 / 60);
  const wave = game.fire[0];
  assert.equal(wave.origins.length, 4);
  assert.ok(wave.tiles.length > 50);
  const packet = { ...base, changes: { time: game.time, bombs: [], fire: game.fire, events: game.events } };
  const bytes = Wire.encodeState(packet, seats);
  assert.deepEqual(Wire.decodeState(bytes, seats), packet);
  assert.ok(bytes.length < 350);
  for (let n = 0; n < bytes.length; n++) assert.throws(() => Wire.decodeState(bytes.subarray(0, n), seats));
  t.diagnostic(wave.tiles.length + ' flame tiles in a ' + bytes.length + '-byte state update');
  for (const fire of [[], [{ ...wave, futureProperty: 1 }], [{ ...wave, tiles: [{ ...wave.tiles[0], kind: 'future' }] }]]) {
    const next = { ...base, changes: { fire } };
    assert.deepEqual(Wire.decodeState(Wire.encodeState(next, seats), seats), next);
  }
});

test('rolling and airborne progress reuse bomb records, while impacts and ownership changes replace them', () => {
  const previous = [
    { id: 1, owner: 1, c: 6, r: 3, passIds: [], end: 2.31, air: { age: .01, duration: .36, laps: 0, toC: 8, toR: 3 } },
    { id: 2, owner: 3, c: 7, r: 2, passIds: [], end: 2.51, slide: { f: .3, c: 7, r: 1 } },
  ];
  const bombs = structuredClone(previous);
  bombs[0].air.age += 1 / 60;
  bombs[1].slide.f = .74;
  const packet = { ...base, changes: { time: 1.3, bombs, nextEventId: 29 } };
  const bytes = Wire.encodeState(packet, seats, previous);
  assert.ok(bytes.length < Wire.encodeState(packet, seats).length / 2);
  assert.deepEqual(Wire.decodeState(bytes, seats, previous), packet);
  assert.throws(() => Wire.decodeState(bytes, seats));
  assert.equal(previous[0].air.age, .01);
  assert.equal(previous[1].slide.f, .3);
  bombs[0].air = null;
  bombs[0].passIds = [2];
  bombs[1].owner = null;
  assert.deepEqual(Wire.decodeState(Wire.encodeState(packet, seats, previous), seats), packet);
});

test('binary input preserves every direction/action pair and safe sequence IDs', () => {
  for (const seq of [1, 127, 128, 0xffffffff, Number.MAX_SAFE_INTEGER]) {
    for (const dir of [null, 'up', 'right', 'down', 'left']) {
      for (const action of [null, 'bomb', 'punch']) {
        const input = { t: 'input', round: 1, seq, dir, action };
        const bytes = Wire.encodeInput(input);
        assert.deepEqual(Wire.decodeInput(bytes), input);
        if (seq < 128) assert.equal(bytes.length, 3);
      }
    }
  }
});

test('six seats and a mixed patch stay compact when 48 bombs are on the board', t => {
  const previous = Array.from({ length: 48 }, (_, i) => ({
    id: 250 + i, owner: 1 + i % 6, c: 2 + i % 16, r: 1 + 2 * Math.floor(i / 16),
    end: 12.5, passIds: [], liftable: false, range: 8,
  }));
  previous[2].air = { age: .1, duration: .36, laps: 0, toC: 7, toR: 1 };
  const bombs = structuredClone(previous).slice(1);
  bombs[0].slide = { f: .01, c: 4, r: 1 };
  bombs[1].air.age += 1 / 60;
  bombs.push({ ...bombs.at(-1), id: 298, r: 7 });
  const sixSeats = [...seats, [5, 41, 'down', 123], [6, 822, 'up', 999]];
  const packet = { ...base, seats: sixSeats, changes: {
    bombs, events: [{ id: 776, time: 10.4, playerId: 6, type: 'kick' }],
  } };
  const compact = Wire.encodeState(packet, seats, previous);
  const full = Wire.encodeState(packet, seats);
  assert.deepEqual(Wire.decodeState(compact, seats, previous), packet);
  assert.ok(compact.length < full.length / 10);
  t.diagnostic('48 bombs and six seats: ' + compact.length + ' bytes for the delta, ' + full.length + ' bytes for a full bomb list');
});

test('idle packets omit previous seats and dynamic player values retain float64 precision', t => {
  const idle = { ...base, round: 1 };
  const idleBytes = Wire.encodeState(idle, seats);
  assert.equal(idleBytes.length, 18);
  const decodedIdle = Wire.decodeState(idleBytes, seats);
  assert.deepEqual(decodedIdle, idle);
  assert.equal(decodedIdle.seats, seats);
  assert.throws(() => Wire.decodeState(idleBytes));
  const players = [
    { id: 1, x: 155.02500000000003, y: 109.99999999999999, walk: 1.033333333333335, dir: 'left', moving: true, walking: true },
    { id: 2, x: -0, y: 114.99999999999999, walking: false, moving: true, dir: null, walk: null, action: null },
    { id: 3, y: 31.000000000000004, stun: 1.1900000000023, life: 2, notice: { text: '¡Dizzy! 💥', until: 6.2 } },
    { id: 4, x: 74.66666666666699, walk: .08333333333333333 }
  ];
  const packet = { ...base, players };
  assert.deepEqual(Wire.decodeState(Wire.encodeState(packet, seats), seats), packet);
  const fourMoving = { ...idle, players: seats.map(([id]) => ({ id, x: 135.123456789, walk: 1.2333333333 })) };
  const bytes = Wire.encodeState(fourMoving, seats).length;
  t.diagnostic('Application payload bytes: idle ' + idleBytes.length + ', four moving ' + bytes + ', movement input 3');
  assert.ok(bytes < Buffer.byteLength(JSON.stringify(fourMoving)) / 2);
});

test('changed roster, removals and game events survive typed Node buffers and browser ArrayBuffers', () => {
  const game = Sim.createGame(rules);
  const p = Sim.addPlayer(game, 1, 'white');
  Sim.act(game, 1, 'bomb');
  const packet = { ...base, round: 7, seats: [[3, 20, null, 17], [1, 712, 'up', 5]],
    changes: { map: game.map, time: Number.EPSILON, events: [...game.events, {id: 997, type:'blast', time: .9999999999997, playerId:null}],
      bombs: game.bombs, waiting:[{id:3,color:'black'}], result:null, unknownNumeric: 3.141592653589793 },
    players: [p], removed:[4, 2] };
  const encoded = Wire.encodeState(packet, seats);
  const padded = Buffer.concat([Buffer.alloc(29), Buffer.from(encoded), Buffer.alloc(3)]);
  assert.deepEqual(Wire.decodeState(padded.subarray(29, 29 + encoded.length), seats), packet);
  const browser = { TextEncoder, TextDecoder };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/wire'), 'utf8'), browser);
  const received = browser.ArenaWire.decodeState(encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.length), seats);
  assert.deepEqual(structuredClone(received), packet);
  assert.deepEqual(Wire.decodeState(browser.ArenaWire.encodeState(packet, seats), seats), packet);
});

test('small maps span row boundaries, future cells/events/nullable patch fields stay lossless', () => {
  for (const map of [[[0]], [[3,2,1],[1,0,3]], [[65535]], [], [[0,1],[2]]]) {
    const events = [{id:2, playerId:null, type:'future-sound', time: 1.1, note:'new format'}];
    const packet = { ...base, changes: { map, events, time:null }, players:[{id:2, walk:null, walking:null, dir:'future'}] };
    assert.deepEqual(Wire.decodeState(Wire.encodeState(packet)), packet);
  }
});

test('rejects truncated, oversized, malformed and mismatched packets', () => {
  const input = Wire.encodeInput({t:'input',round:Number.MAX_SAFE_INTEGER,seq:Number.MAX_SAFE_INTEGER,dir:'left',action:'bomb'});
  assert.deepEqual(Wire.decodeInput(input).seq, Number.MAX_SAFE_INTEGER);
  for (let i = 0; i < input.length; i++) assert.throws(() => Wire.decodeInput(input.subarray(0, i)));
  for (const bad of [[0x40,1,0], [0x47,1,1], [0x58,1,1], [0x40,1,0x81,0], [0x40,1,1,1], [0x80,1,1], new Uint8Array(1000)]) {
    assert.throws(() => Wire.decodeInput(Uint8Array.from(bad)));
  }
  const packet = { ...base, changes: { map:rules.map, result:'winner', events:[] }, players:[{id:2,action:null}], removed:[1] };
  const bytes = Wire.encodeState(packet);
  for (let i = 0; i < bytes.length; i++) assert.throws(() => Wire.decodeState(bytes.subarray(0, i)));
  assert.throws(() => Wire.decodeState(input));
  assert.throws(() => Wire.decodeState(Buffer.concat([bytes,Buffer.from([0])])));
});
