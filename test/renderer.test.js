'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sim = require('../game/simulation');
const sprites = require('../public/assets/sprites.json');
const source = fs.readFileSync(path.join(__dirname, '../public/renderer.js'), 'utf8');
const paletteSource = fs.readFileSync(path.join(__dirname, '../public/palette.js'), 'utf8');
const art = { ground: 'ground', tiles: 'tiles', hero: 'hero', items: 'items', stageGround: 'stageGround', stageTiles: 'stageTiles',
  maxPickup: 'maxPickup', maxPickupFlash: 'maxPickupFlash' };

function wave(id, born, c) {
  return { id, born, origins: [{ c, r: 1 }], tiles: [{ c, r: 1, kind: 'center', angle: 0 }] };
}

function harness(options) {
  let now = 0;
  const draws = [];
  const opacities = [];
  const ctx = {
    drawImage(...args) { draws.push(args); if (args[0] === art.hero) opacities.push(this.globalAlpha ?? 1); },
    translate() {}, save() {}, restore() {},
    beginPath() {}, fill() {}, ellipse(...args) { draws.push(['shadow', ...args]); },
    fillRect(...args) { draws.push([this.fillStyle === '#09110c' ? 'shadow' : 'dust', ...args]); },
  };
  const canvas = { width: 420, height: 270, getContext() { return ctx; } };
  const scope = { BomberSim: sim, window: {}, document: { createElement: () => canvas }, performance: { now: () => now } };
  vm.runInNewContext(paletteSource, scope);
  scope.PlayerPalette = scope.window.PlayerPalette;
  const Renderer = vm.runInNewContext(source + '\nArenaRenderer', scope);
  const renderer = new Renderer(canvas, sprites, art, {white: {hero: art.hero}}, options);
  const state = { map: Array.from({ length: 13 }, () => Array(21).fill(0)), loot: [], bombs: [],
    players: [], fire: [], debris: [], itemBurns: [], time: 0 };
  return {
    renderer, state, opacities,
    at(milliseconds) { now = milliseconds; },
    draw(time, fire, type = art.hero, resultElapsed = 0, winner = null) {
      Object.assign(state, { time, fire });
      draws.length = 0;
      opacities.length = 0;
      renderer.draw(state, winner, resultElapsed);
      return type == null ? draws.slice() : draws.filter(call => call[0] === type);
    }
  };
}

test('short direction taps show alternating feet while the resting position stays fixed', () => {
  const h = harness();
  const player = { id: 1, color: 'white', x: 95, y: 110, dir: 'down', life: 3, walking: false, moving: false, walk: 0 };
  h.state.players.push(player);
  const position = h.draw(0, [])[0].slice(5, 7);
  for (const [at, direction, strip, foot] of [[10, 'left', 0, 1], [130, 'left', 0, 3], [250, 'up', 3, 1], [370, 'right', 2, 3], [490, 'down', 1, 1]]) {
    h.renderer.observeStep(1, direction, at);
    h.at(at + 30);
    const drawn = h.draw((at + 30) / 1000, [])[0];
    assert.deepEqual(drawn.slice(1, 5), sprites.frames[sprites.walk[strip][foot]]);
    assert.deepEqual(drawn.slice(5, 7), position);
  }
  h.at(580);
  assert.deepEqual(h.draw(.58, [])[0].slice(1, 5), sprites.frames[sprites.walk[1][0]]);
});

test('holding a direction against a wall cycles walk frames at the same position', () => {
  const h = harness();
  const player = { color: 'white', x: 95, y: 110, dir: 'right', life: 3, walking: true, moving: false, walk: 0 };
  h.state.players.push(player);
  const restingPosition = h.draw(0, [])[0].slice(5, 7);
  for (const [frame, walk] of [[1, .1], [2, .2], [3, .3]]) {
    player.walk = walk;
    const drawn = h.draw(walk, [])[0];
    assert.deepEqual(drawn.slice(1, 5), sprites.frames[sprites.walk[2][frame]]);
    assert.deepEqual(drawn.slice(5, 7), restingPosition);
  }
});

test('stage changes refresh the terrain and use the matching burn frames', () => {
  const stages = require('../public/assets/stages.json');
  const h = harness({ stages });
  h.state.stage = 'sand';
  h.state.map[2][3] = 1;
  h.state.debris = [{c:4,r:3,born:8,opensAt:8.4}];
  const sand = h.draw(8.16, [], null);
  assert.deepEqual(sand.filter(call => call[0] === 'stageGround')[0].slice(1,3), [0,810]);
  assert.deepEqual(sand.filter(call => call[0] === 'stageTiles')[0].slice(1,7), [0,0,20,20,60,50]);
  assert.deepEqual(sand.filter(call => call[0] === 'tiles').map(call => call.slice(1,7)), [[60,160,20,20,80,60]]);
  h.state.stage = 'tidal';
  const tidal = h.draw(8.16, [], 'stageTiles');
  assert.deepEqual(tidal[0].slice(1,7), [60,20,20,20,80,60]);
});

test('the rush uses the stage block during the fall, knockout and landing', () => {
  const stages = require('../public/assets/stages.json');
  for (const id of ['forest', 'cave', 'sand']) {
    const h = harness({ stages });
    h.state.stage = id;
    h.state.map[11][2] = 1;
    h.state.rush = { falling: [{c:2,r:10,at:182.45}], impacts: [{c:2,r:11,at:182}] };
    h.state.players = [{id:1,color:'white',x:50,y:230,life:0,knockout:'rock',stunStartedAt:182,stun:182.46}];
    const [sx, sy, atlas = 'tiles'] = stages[id].permanent;
    const blocks = h.draw(182.08, [], null).filter(call => call[0] === 'tiles' || call[0] === 'stageTiles');
    assert.equal(blocks.length, 3);
    for (const block of blocks) assert.deepEqual(block.slice(0,5), [atlas,sx,sy,20,20]);
    assert.equal(blocks[0][6], 230);
    assert.ok(blocks[2][6] < 200);
  }
});

test('the celebration keeps moving through the apex at center and along the top edge', () => {
  for (const y of [30, 130]) {
    const h = harness();
    const winner = { id: 1, color: 'white', x: 50, y };
    const frames = Array.from({ length: 24 }, (_, i) => h.draw(0, [], art.hero, .3 + i/60, winner)[0]);
    const heights = frames.map(frame => frame[6]);
    const apex = Math.min(...heights);
    assert.ok(apex >= -10, 'the whole jump fits above a winner at the top edge');
    assert.ok(apex < heights[0] && apex < heights.at(-1), 'the feet rise and return to the floor');
    assert.ok(heights.filter(height => height === apex).length <= 5, 'the apex does not hold for more than five frames at 60 Hz');
    assert.equal(frames.filter(frame => frame[1] === 321).length, 12, 'the airborne cel is shown for 200 ms');
    assert.ok(frames.every(frame => frame[3] === frame[7] && frame[4] === frame[8]), 'the original cels are not rescaled');
  }
});

test('falling rocks step through four pixel shadows and dust their confirmed impacts', () => {
  const h = harness();
  const first = { c: 2, r: 11, at: 182 }, following = { c: 2, r: 10, at: 182.45 };
  h.state.rush = { falling: [first], impacts: [] };
  const initial = h.draw(181.15, [], 'shadow');
  assert.deepEqual(initial.map(call => call.slice(1)), [[49, 235, 3, 1], [48, 236, 5, 1], [49, 237, 3, 1]]);
  assert.deepEqual(h.draw(181.32, [], 'shadow'), initial, 'the first cel holds its size and position');
  const shadowWidths = [181.4, 181.6, 181.9].map(time =>
    Math.max(...h.draw(time, [], 'shadow').map(call => call[3])));
  assert.deepEqual(shadowWidths, [9, 13, 19]);
  const early = h.draw(181.55, [], 'tiles')[0][6];
  const late = h.draw(181.9, [], 'tiles')[0][6];
  assert.ok(late > early && late < 220);
  h.state.rush.falling = [first, following];
  assert.equal(h.draw(181.95, [], 'shadow').length, 11, 'the two airborne rocks each have one shadow cel');

  h.state.rush = { falling: [following], impacts: [first] };
  assert.equal(h.draw(182.08, [], 'dust').length, 6);
  assert.equal(h.draw(182.29, [], 'dust').length, 0);
  h.state.result = 'winner';
  assert.equal(h.draw(182.29, [], 'shadow').length, 0);
});

test('both knockouts use full-size, opaque atlas frames and then disappear', () => {
  for (const knockout of ['blast', 'rock']) {
    const h = harness(), stun = 182 + sim.KO_FRAMES * sim.KO_FRAME_SECONDS;
    h.state.players = [{ id: 1, color: 'white', x: 50, y: 230, life: 0, knockout, stunStartedAt: 182, stun }];
    const first = h.draw(182.01, [])[0];
    assert.deepEqual(first.slice(1, 5), [0, 30, 20, 30]);
    assert.deepEqual(h.opacities, [1]);
    const last = h.draw(182.425, [])[0];
    assert.deepEqual(last.slice(1, 5), [120, 30, 20, 30]);
    assert.equal(last[8], 30);
    assert.deepEqual(h.opacities, [1]);
    assert.equal(h.draw(stun, []).length, 0);
  }
});

test('scattered loot arcs away from the knockout through a frozen result and lands once', () => {
  const h = harness();
  h.state.result = 'winner';
  h.state.loot.push({ c: 4, r: 2, item: 1, visibleAt: 16.7, scatter: { c: 2, r: 2, startAt: 16.15 } });
  assert.equal(h.draw(16, [], art.items, .1).length, 0);
  const pop = h.draw(16, [], art.items, .4)[0];
  assert.ok(pop[5] > 41 && pop[5] < 81 && pop[6] < 41);
  const landed = h.draw(16, [], art.items, .75);
  assert.equal(landed.length, 1);
  assert.deepEqual(landed[0].slice(5, 7), [81, 41]);
});

test('Top Up alternates between brief gold pulses and the purple icon once landed', () => {
  const h = harness();
  h.state.loot.push({ c: 4, r: 2, item: 2, maxPower: true, visibleAt: 90.55, scatter: { c: 1, r: 0, startAt: 90 } });
  assert.equal(h.draw(90.3, [], art.maxPickup).length, 1);
  assert.equal(h.draw(90.55, [], art.maxPickupFlash).length, 1);
  assert.equal(h.draw(90.8, [], art.maxPickup).length, 1);
  assert.equal(h.draw(91.84, [], art.maxPickupFlash).length, 1);
  assert.equal(h.draw(92.1, [], art.maxPickup).length, 1);
});

test('head impacts draw 250 ms of dizzy frames while current and legacy blast stuns retain their original cycle', () => {
  const h = harness();
  const player = { id: 1, color: 'white', dir: 'down', x: 50, y: 30, life: 3, safe: 0, stunStartedAt: 9, stun: 9.25 };
  h.state.players = [player];
  const frame = time => h.draw(time, [])[0].slice(1, 5);
  const dizzy = index => sprites.frames[sprites.dizzy[index]];
  const standing = sprites.frames[sprites.walk[1][0]];
  assert.deepEqual(frame(9), dizzy(0));
  assert.deepEqual(frame(9.10), dizzy(1));
  assert.deepEqual(frame(9.249), dizzy(2));
  assert.deepEqual(frame(9.25), standing);
  player.stun = 10.15;
  for (const legacy of [false, true]) {
    if (legacy) delete player.stunStartedAt;
    assert.deepEqual(frame(9), dizzy(0));
    assert.deepEqual(frame(9.70), dizzy(7));
    assert.deepEqual(frame(9.77), dizzy(0));
    assert.deepEqual(frame(10.149), dizzy(4));
    assert.deepEqual(frame(10.15), standing);
  }
});

test('a confirmed explosion that arrives and clears between frames gets a single visible flash', () => {
  const h = harness();
  const bolt = wave(19, 4, 3);
  h.renderer.observeFire([bolt], 2, 4);
  h.renderer.observeFire([], 2, 4.65);
  const first = h.draw(4.65, []);
  assert.equal(first.length, 1);
  assert.equal(first[0][2], 60, 'first paint uses the full colored flame');
  assert.equal(h.state.fire.length, 0, 'presentation leaves the authoritative fire list empty');
  h.at(80);
  assert.equal(h.draw(4.73, [])[0][2], 60);
  h.at(130);
  assert.equal(h.draw(4.78, [])[0][2], 120, 'short catch-up fades into the existing smoke sprite');
  h.at(185);
  assert.equal(h.draw(4.835, []).length, 0);
  h.renderer.observeFire([bolt], 2, 4.85);
  assert.equal(h.draw(4.85, []).length, 0, 'a repeated recovery packet cannot replay the same blast');
});

test('timely overlap keeps original atlas frames and each wave draws only once per cell', () => {
  const h = harness();
  const a = wave(1, 3, 3), b = wave(2, 3, 5);
  b.tiles.push(a.tiles[0]);
  h.renderer.observeFire([a, b], 1, 3);
  for (const [ms, expectedX] of [[0,20],[55,40],[135,60],[250,40]]) {
    h.at(ms);
    if (ms === 55) h.renderer.observeFire([a, b], 1, 3.055);
    const blasts = h.draw(3 + ms / 1000, [a, b]);
    assert.equal(blasts.length, 2);
    assert.ok(blasts.every(call => call[1] === expectedX && call[2] === 60));
  }
  h.at(470);
  assert.ok(h.draw(3.47, [a, b]).every(call => call[2] === 120));
  h.at(600);
  h.renderer.observeFire([a, b], 1, 3.60);
  assert.equal(h.draw(3.60, []).length, 0, 'a repeat cannot start a second flash');
});

test('a late batch skips stale blasts and resets on a new round, reconnect, or tab suspension', () => {
  const h = harness();
  const old = wave(1, 2, 3), recent = wave(2, 3, 5);
  h.renderer.observeFire([old, recent], 1, 3.65);
  assert.equal(h.draw(3.65, []).length, 1);
  h.renderer.observeFire([], 2, 0);
  assert.equal(h.draw(0, []).length, 0);
  h.renderer.observeFire([recent], 2, 3);
  h.renderer.observeFire([], 2, 3.4, true);
  assert.equal(h.draw(3.4, []).length, 0);
  h.renderer.observeFire([recent], 2, 3.4);
  h.renderer.clearFire();
  assert.equal(h.draw(3.4, []).length, 0);
  h.renderer.observeFire([recent], 2, 3.4);
  h.at(2000);
  assert.equal(h.draw(3.4, []).length, 0, 'a suspended tab cannot play queued flashes on resume');
  h.renderer.observeFire([recent], 2, 3.4, true);
  assert.equal(h.draw(5.4, []).length, 0, 'several seconds of queued socket messages cannot replay old history');
});
