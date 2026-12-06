'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Sim = require('../game/simulation');
const rules = require('../game/rules.json');
const step = 1 / 60;

function frames(game, count, directions) {
  for (let i = 0; i < count; i++) Sim.tick(game, rules, step, directions);
}

function freshBattle(count = 2) {
  const game = Sim.createGame(rules);
  ['white', 'black', 'purple', 'orange', 'green', 'red'].slice(0, count).forEach((color, i) => Sim.addPlayer(game, i + 1, color));
  frames(game, 600);
  assert.equal(game.phase, 'playing');
  return game;
}

test('touch rounds interior rocks from farther away while prediction matches the server', () => {
  function setup(y, touchAssist = false, obstacle = 1) {
    const game = Sim.createGame(rules);
    const player = Sim.addPlayer(game, 1);
    for (let row = 4; row <= 6; row++) game.map[row].fill(0, 3, 8);
    game.map[5][5] = obstacle;
    Object.assign(player, { x: 95, y, touchAssist });
    return { game, player };
  }
  for (const { game, player } of [setup(106), setup(108, true)]) {
    const predicted = { ...player };
    for (let i = 0; i < 24; i++) {
      Sim.predictMove(game, predicted, 'right', step);
      Sim.tick(game, rules, step, {1: 'right'});
      assert.ok(Sim.canEnter(game, player, player.x, player.y));
      assert.deepEqual([predicted.x, predicted.y], [player.x, player.y]);
    }
    assert.ok(player.x > 110 && player.y < 100, 'rounds into the clear lane');
  }
  for (const blocked of [setup(106.25), setup(108.25, true), setup(110, true), setup(105, true, 2)]) {
    const initial = [blocked.player.x, blocked.player.y];
    frames(blocked.game, 24, {1: 'right'});
    assert.deepEqual([blocked.player.x, blocked.player.y], initial);
  }
});

test('touch rounds preserve eight visible Skates levels and scale movement for everyone', () => {
  for (const hasTouch of [false, true]) {
    const game = Sim.createGame(rules);
    Sim.addPlayer(game, 1);
    Sim.addPlayer(game, 2).touchAssist = hasTouch;
    frames(game, 600);
    const [desktop, other] = game.players;
    other.touchAssist = !hasTouch; // A device change applies to the next round.
    const [c, r] = [6, 5];
    game.map[r].fill(0, c - 1, c + 3);
    const x = (c + .5) * Sim.TILE_SIZE, y = (r + .5) * Sim.TILE_SIZE;
    Object.assign(desktop, { x, y });
    for (let level = 1; level <= 8; level++) {
      assert.equal(desktop.speed, level);
      const predicted = Sim.predictMove(game, { ...desktop }, 'right', step);
      frames(game, 1, { [desktop.id]: 'right' });
      assert.equal(desktop.x, predicted.x);
      const expectedSpeed = 74 + (level - 1) * (hasTouch ? 55 / 7 : 11);
      assert.ok(Math.abs((desktop.x - x) / step - expectedSpeed) < 1e-9);
      desktop.x = x;
      game.loot.push({ c, r, item: 3, visibleAt: 0 });
      frames(game, 1);
    }
    assert.equal(desktop.speed, 8);
    Object.assign(desktop, { speed: 2 });
    game.loot.push({ c, r, item: 2, maxPower: true, visibleAt: 0 });
    frames(game, 1);
    assert.deepEqual([desktop.speed, desktop.capacity, desktop.range], [8, 8, 8]);
    Object.assign(other, { x, y, speed: 8 });
    const predictedOther = Sim.predictMove(game, { ...other }, 'right', step);
    const predictedDesktop = Sim.predictMove(game, { ...desktop }, 'right', step);
    assert.equal(predictedOther.x, predictedDesktop.x);
  }
});

test('beginner rounds give touch and desktop the same visible limits for pickups and Top Up', () => {
  const game = Sim.createGame(rules);
  Sim.addPlayer(game, 1);
  Sim.addPlayer(game, 2).touchAssist = true;
  game.beginnerCaps = true;
  frames(game, 600);
  for (const player of game.players) {
    const c = Math.floor(player.x / Sim.TILE_SIZE), r = Math.floor(player.y / Sim.TILE_SIZE);
    game.loot.push({ c, r, item: 2, maxPower: true, visibleAt: 0 });
    frames(game, 1);
    assert.deepEqual([player.capacity, player.speed, player.range, player.kick, player.punch, player.glove], [4, 4, 6, 1, 1, 1]);
    for (const item of [1, 2, 3]) {
      game.loot.push({ c, r, item, visibleAt: 0 });
      frames(game, 1);
    }
    assert.deepEqual([player.capacity, player.speed, player.range], [4, 4, 6]);
    Object.assign(player, { x: 130, y: 110 });
    game.map[5].fill(0, 5, 9);
    frames(game, 1, { [player.id]: 'right' });
    assert.ok(Math.abs((player.x - 130) / step - 107) < 1e-9);
  }
});

test('touch practice uses the same eight-level Skates curve', () => {
  const game = Sim.createGame(rules);
  const player = Sim.addPlayer(game, 1);
  Object.assign(player, { x: 130, y: 110, touchAssist: true, speed: 7 });
  game.map[5].fill(0, 5, 9);
  game.loot.push({ c: 6, r: 5, item: 3, visibleAt: 0 });
  frames(game, 1);
  assert.equal(player.speed, 8);
  frames(game, 1, { [player.id]: 'right' });
  assert.ok(Math.abs((player.x - 130) / step - 129) < 1e-9);
});

test('Kids Mode keeps the last heart and moves the bomber off a falling block', () => {
  const game = Sim.createGame(rules);
  const player = Sim.addPlayer(game, 1);
  Object.assign(player, { x: 50, y: 230, life: 1, kidsMode: true });
  game.fire.push({ born: 0, tiles: [{ c: 2, r: 11 }] });
  frames(game, 1);
  assert.equal(player.life, 1);
  game.time = game.hurryAt + 2 - step;
  frames(game, 1);
  assert.equal(game.map[11][2], 1);
  assert.notDeepEqual([player.x, player.y], [50, 230]);
  assert.ok(Sim.canEnter(game, player, player.x, player.y));
  assert.equal(player.life, 1);
});

test('rush starts at 1:30 after play begins and follows the full clockwise spiral at 450 ms intervals', () => {
  const game = freshBattle();
  const initialMap = structuredClone(game.map);
  const initialRocks = initialMap.flat().filter(tile => tile === 1).length;
  const hurryAt = game.hurryAt;
  assert.ok(Math.abs(hurryAt - 100) < 1e-8);
  game.time = hurryAt - step * 2;
  frames(game, 1);
  assert.equal(game.rush, null);
  frames(game, 1);
  assert.deepEqual(game.rush, { falling: [], impacts: [] });
  frames(game, 69);
  const first = game.rush.falling[0];
  assert.deepEqual(first, { c: 2, r: 11, at: hurryAt + 2 });
  assert.notEqual(game.map[11][2], 1, 'a warning leaves the tile playable');

  // Keep live spectators far from the shrinking path while verifying every scheduled cell.
  game.players.forEach((p, i) => { p.x = 10; p.y = 30 + i * 20; });
  const impacts = [];
  let last;
  for (let i = 0; i < 4100; i++) {
    frames(game, 1);
    assert.ok(game.rush.falling.length <= 2);
    const hit = game.rush.impacts.at(-1);
    if (!hit || hit === last) continue;
    assert.ok(Math.abs(hit.at - (first.at + impacts.length * .45)) < 1e-8);
    assert.ok(game.time >= hit.at - 1e-8 && game.time - hit.at < step + 1e-8);
    assert.notEqual(initialMap[hit.r][hit.c], 1);
    assert.equal(game.map[hit.r][hit.c], 1);
    impacts.push([hit.c, hit.r]);
    last = hit;
  }
  assert.equal(impacts.length, 147);
  assert.equal(new Set(impacts.map(cell => cell.join(','))).size, 147);
  assert.deepEqual(impacts.slice(0, 11), Array.from({ length: 11 }, (_, i) => [2, 11 - i]));
  assert.deepEqual(impacts.slice(11, 14), [[3, 1], [4, 1], [5, 1]]);
  assert.deepEqual(impacts.slice(-3), [[8, 6], [10, 6], [12, 6]], 'the final ring closes the center strip');
  assert.equal(game.map.flat().filter(tile => tile === 1).length, initialRocks + 147);
});

test('rush crushes a full-health practice player through grace, removes bombs and loot, and plays the knockout pose', () => {
  const game = Sim.createGame(rules);
  const p = Sim.addPlayer(game, 1, 'white');
  Object.assign(p, { x: 50, y: 230, safe: 220 });
  assert.equal(game.hurryAt, 90);
  game.time = game.hurryAt + 1.5;
  Sim.act(game, 1, 'bomb');
  game.loot.push({ c: 2, r: 11, item: 12, visibleAt: game.hurryAt + 2.2 });
  frames(game, 29);
  assert.equal(p.life, 3);
  assert.equal(game.bombs.length, 1);
  frames(game, 1);
  assert.deepEqual([p.life, p.knockout, game.map[11][2]], [0, 'rock', 1]);
  assert.equal(game.bombs.length, 0);
  assert.ok(!game.loot.some(item => item.c === 2 && item.r === 11));
  assert.ok(game.events.some(event => event.type === 'ko'));
  assert.equal(game.result, null);
  frames(game, 30);
  assert.equal(game.result, 'lost');
});

test('a rock knockout awards the last multiplayer survivor while side tiles remain safe', () => {
  const game = freshBattle();
  const [p1, p2] = game.players;
  const first = game.hurryAt + 2;
  Object.assign(p1, { x: 50, y: 230, stun: first + 1 });
  Object.assign(p2, { x: 65, y: 230 });
  game.time = first - step;
  frames(game, 1, { 1: 'right' });
  assert.equal(p1.life, 0);
  assert.ok(Math.abs(p1.stun - (first + Sim.KO_FRAMES * Sim.KO_FRAME_SECONDS)) < 1e-8);
  assert.equal(p2.life, 3);
  assert.deepEqual([game.result, game.winner], ['winner', 2]);
});

test('a rock clearing the last bush wins solo practice for a surviving bomber', () => {
  const game = Sim.createGame(rules);
  const bomber = Sim.addPlayer(game, 1, 'white');
  bomber.stun = game.hurryAt + 3;
  game.map = game.map.map(row => row.map(tile => tile === 2 ? 0 : tile));
  game.map[11][2] = 2;
  game.time = game.hurryAt + 2 - step;
  frames(game, 1);
  assert.equal(game.map[11][2], 1);
  assert.equal(game.result, 'win');
});

test('a bomber knocked out on the same tick as the last bush still loses practice', () => {
  const game = Sim.createGame(rules);
  const bomber = Sim.addPlayer(game, 1, 'white');
  game.map = game.map.map(row => row.map(tile => tile === 2 ? 0 : tile));
  game.map[11][2] = 2;
  Object.assign(bomber, { x: 50, y: 110, life: 1 });
  game.time = game.hurryAt + 2 - step;
  game.fire.push({ born: game.time, tiles: [{ c: 2, r: 5 }] });
  frames(game, 1);
  assert.equal(game.map[11][2], 1);
  assert.equal(bomber.life, 0);
  frames(game, 30);
  assert.equal(game.result, 'lost');
});

test('a fatal blast scatters at most six earned upgrades on separate tiles and they can be picked up only after landing', () => {
  const game = freshBattle(3);
  for (let r = 2; r <= 8; r++) game.map[r].fill(0, 5, 12);
  const [victim, collector, other] = game.players;
  Object.assign(victim, { x: 170, y: 110, range: 8, capacity: 8, life: 1 });
  const busy = { c: 6, r: 5 };
  Object.assign(other, { x: 130, y: 110 });
  Sim.act(game, other.id, 'bomb');
  game.loot.push({ c: 10, r: 5, item: 12, visibleAt: game.time });
  game.fire.push({ born: game.time, tiles: [{ c: 8, r: 5 }] });
  frames(game, 1);
  assert.deepEqual([victim.life, victim.knockout], [0, 'blast']);
  const drops = game.loot.filter(item => item.scatter);
  assert.equal(drops.length, 6);
  assert.ok(drops.every(drop => [1, 2].includes(drop.item)));
  assert.equal(new Set(drops.map(({ c, r }) => c + ',' + r)).size, 6);
  assert.ok(drops.every(({ c, r }) => {
    const distance = Math.abs(c - 8) + Math.abs(r - 5);
    return distance >= 2 && distance <= 3 &&
      (c !== busy.c || r !== busy.r) && (c !== 10 || r !== 5);
  }));
  assert.equal(game.events.filter(event => event.type === 'scatter').length, 1);
  const first = drops[0], key = first.item === 1 ? 'range' : 'capacity';
  const base = collector[key];
  Object.assign(collector, { x: (first.c + .5) * 20, y: (first.r + .5) * 20 });
  game.time = first.visibleAt - 2 * step;
  frames(game, 1);
  assert.equal(collector[key], base);
  assert.ok(game.loot.includes(first));
  frames(game, 2);
  assert.equal(collector[key], base + 1);
  assert.ok(!game.loot.includes(first));
});

test('rock KOs scatter only earned items onto clear cells and avoid the next falling rock', () => {
  const game = freshBattle();
  const [victim] = game.players;
  Object.assign(victim, { x: 50, y: 230, kick: 1, speed: 2 });
  game.map[11][4] = 0;
  game.map[9][2] = 0;
  game.time = game.hurryAt + 2 - 2 * step;
  frames(game, 2);
  assert.equal(victim.knockout, 'rock');
  const drops = game.loot.filter(item => item.scatter && !item.maxPower);
  assert.deepEqual(drops.map(drop => drop.item).sort((a, b) => a - b), [3, 12]);
  assert.ok(drops.every(({ c, r }) => game.map[r][c] === 0 && (c !== 2 || r !== 10)));
});

test('Hurry Up tosses one contestable MAX pickup per survivor and boosts equipment after landing', () => {
  const game = freshBattle(3);
  const [collector, rival, eliminated] = game.players;
  eliminated.life = 0;
  collector.life = 2;
  game.time = game.hurryAt - 2 * step;
  frames(game, 1);
  assert.ok(!game.loot.some(item => item.maxPower));
  frames(game, 1);
  const drops = game.loot.filter(item => item.maxPower);
  assert.equal(drops.length, 2);
  assert.notDeepEqual([drops[0].c, drops[0].r], [drops[1].c, drops[1].r]);
  for (const { c, r, visibleAt } of drops) {
    assert.equal(game.map[r][c], 0);
    assert.ok(c !== 2 || r < 7, 'keeps clear of the first falling blocks');
    for (const player of [collector, rival]) {
      assert.ok(Math.abs(c - Math.floor(player.x / 20)) + Math.abs(r - Math.floor(player.y / 20)) >= 2);
    }
    assert.ok(visibleAt > game.time);
  }

  const [first, second] = drops;
  Object.assign(collector, { x: first.c * 20 + 10, y: first.r * 20 + 10 });
  frames(game, 1);
  assert.ok(game.loot.includes(first), 'the pickup cannot be collected while airborne');
  assert.equal(collector.capacity, 2);
  frames(game, 38);
  assert.equal(game.loot.filter(item => item.maxPower).length, 1, 'the drop happens only once');
  assert.deepEqual([collector.capacity, collector.range, collector.speed, collector.kick, collector.punch, collector.glove, collector.life],
    [8, 8, 8, 1, 1, 1, 2]);
  Object.assign(collector, { x: second.c * 20 + 10, y: second.r * 20 + 10 });
  Sim.act(game, collector.id, 'bomb');
  Object.assign(collector, { x: first.c * 20 + 10, y: first.r * 20 + 10 });
  game.bombs.at(-1).end = game.time + step;
  frames(game, 1);
  assert.ok(!game.loot.includes(second), 'an explosion burns the unclaimed pickup');
});

test('multiplayer shuffles the board and all identities while keeping 102 bushes and four matching escape pockets', () => {
  const layouts = new Set(), p1Colors = new Set(), p1Corners = new Set();
  for (let seed = 1; seed <= 64; seed++) {
    let state = seed;
    const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const game = Sim.createGame(rules, random);
    const p1 = Sim.addPlayer(game, 1);
    const practice = game.map.flat().join('');
    assert.equal(game.phase, 'practice');
    assert.equal(game.map.flat().filter(tile => tile === 2).length, 102);
    for (let id = 2; id <= 4; id++) Sim.addPlayer(game, id);
    assert.equal(game.map.flat().filter(tile => tile === 2).length, 102);
    assert.notEqual(game.map.flat().join(''), practice, 'the battle has its own layout');
    for (let r = 0; r < 13; r++) for (let c = 0; c < 21; c++) {
      assert.equal(game.map[r][c] === 1, rules.map[r][c] === 1);
      assert.equal(game.map[r][c], game.map[r][20 - c]);
      assert.equal(game.map[r][c], game.map[12 - r][c]);
    }
    for (const [c, r] of [[2, 1], [3, 1], [2, 2], [2, 3], [3, 3]]) assert.equal(game.map[r][c], 0);
    const corners = [[50, 30], [370, 230], [370, 30], [50, 230]];
    for (const p of game.players) assert.deepEqual([p.x, p.y], corners[p.corner - 1]);
    assert.equal(new Set(game.players.map(p => p.color)).size, 2);
    assert.equal(new Set(game.players.map(p => p.corner)).size, 4);
    assert.deepEqual(game.loot, [], 'hidden items must not enter a starting snapshot');
    layouts.add(game.map.flat().join(''));
    p1Colors.add(p1.color);
    p1Corners.add(p1.corner);
  }
  assert.equal(layouts.size, 64);
  assert.equal(p1Colors.size, 8);
  assert.equal(p1Corners.size, 4);
});

test('each randomized round hides the same starter upgrade near each of the six clear spawns', () => {
  const game = Sim.createGame(rules, () => 0);
  Sim.addPlayer(game, 1);
  Sim.addPlayer(game, 2);
  frames(game, 600);
  const targets = [[2, 4, 2, 3], [18, 8, 18, 9], [18, 4, 18, 3], [2, 8, 2, 9], [10, 4, 10, 3], [10, 8, 10, 9]];
  const revealed = [];
  for (const [c, r, fromC, fromR] of targets) {
    assert.equal(game.map[r][c], 2);
    game.bombs.push({ id: game.nextBombId++, c: fromC, r: fromR, range: 1, end: game.time, passIds: [] });
    frames(game, 1);
    const loot = game.loot.find(item => item.c === c && item.r === r);
    assert.ok(loot?.visibleAt > game.time);
    revealed.push(loot.item);
  }
  assert.deepEqual(revealed, [2, 2, 2, 2, 2, 2]);
});

test('the top and bottom center spawns have mirrored escape routes for their first bombs', () => {
  for (let seed = 0; seed <= 64; seed++) {
    let state = seed;
    const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const game = Sim.createGame(rules, seed ? random : undefined);
    for (const id of Sim.SLOTS) Sim.addPlayer(game, id);
    assert.equal(game.map.flat().filter(tile => tile === 2).length, 102);
    const top = game.players.find(player => player.corner === 5);
    const bottom = game.players.find(player => player.corner === 6);
    assert.deepEqual([top.x, top.y, bottom.x, bottom.y], [210, 30, 210, 230]);
    frames(game, 600);
    Sim.act(game, top.id, 'bomb');
    Sim.act(game, bottom.id, 'bomb');
    frames(game, 32, { [top.id]: 'down', [bottom.id]: 'up' });
    frames(game, 16, { [top.id]: 'left', [bottom.id]: 'right' });
    frames(game, 130);
    assert.equal(game.bombs.length, 0);
    assert.deepEqual([top.life, bottom.life], [3, 3]);
  }
});

for (const count of [4, 6]) {
  test(count + ' players are paired by color, friendly fire can finish a teammate, and the last team wins', () => {
    const game = freshBattle(count);
    assert.equal(game.teamMode, true);
    const teams = Array.from({ length: count / 2 }, (_, i) => game.players.filter(p => p.team === i + 1));
    assert.ok(teams.every(pair => pair.length === 2));
    assert.equal(new Set(teams.map(pair => pair[0].color)).size, count / 2);
    assert.ok(teams.every(([a, b]) => a.color === b.color));
    const [allyA, allyB] = teams[0];
    const c = Math.floor(allyB.x / 20), r = Math.floor(allyB.y / 20);
    allyB.life = 1;
    game.bombs.push({ id: game.nextBombId++, c, r, owner: allyA.id, range: 1, end: game.time, passIds: [] });
    frames(game, 1);
    assert.equal(allyB.life, 0);
    assert.equal(game.result, null);
    teams.slice(1).flat().forEach(p => { p.life = 0; });
    frames(game, 1);
    assert.deepEqual([game.result, game.winner, game.winnerTeam, game.winnerColor], ['winner', allyA.id, allyA.team, allyA.color]);
    Sim.removePlayer(game, allyA.id);
    assert.equal(game.winnerColor, allyB.color, 'the winning team remains identifiable during celebration');
  });
}

test('countdown changes between free-for-all and pairs as the roster changes', () => {
  const game = Sim.createGame(rules, () => .37);
  function verify(teamMode, count) {
    assert.equal(game.teamMode, teamMode);
    assert.equal(game.players.length, count);
    const colors = game.players.map(p => p.color);
    if (teamMode) {
      assert.equal(new Set(colors).size, count / 2);
      assert.ok(game.players.every(p => game.players.filter(ally => ally.team === p.team).length === 2));
    } else {
      assert.equal(new Set(colors).size, count);
      assert.ok(game.players.every(p => p.team === null));
    }
  }
  for (const id of Sim.SLOTS) {
    Sim.addPlayer(game, id);
    verify(id === 4 || id === 6, id);
    if (id === 1) assert.equal(game.phase, 'practice');
  }
  Sim.removePlayers(game, [1, 4]);
  verify(true, 4);
  assert.ok(game.players.every(p => p.corner <= 4));
  Sim.removePlayer(game, 3);
  verify(false, 3);
});

test('P2 starts a fresh battle and each additional pre-start join gets a full ten seconds', () => {
  const game = Sim.createGame(rules);
  const p1 = Sim.addPlayer(game, 1, 'white');
  Sim.act(game, 1, 'bomb');
  frames(game, 50, { 1: 'right' });
  p1.life = 1;
  const p2 = Sim.addPlayer(game, 2, 'red');
  assert.equal(p1.life, 3);
  assert.equal(p1.x, 50);
  assert.deepEqual(game.bombs, []);
  assert.equal(game.startsAt, game.time + 10);
  const initialX = p2.x;
  frames(game, 540, { 2: 'left' });
  assert.equal(p2.x, initialX);
  Sim.act(game, 2, 'bomb');
  assert.deepEqual(game.bombs, []);
  Sim.addPlayer(game, 3, 'yellow');
  assert.equal(game.startsAt, game.time + 10);
  frames(game, 599);
  Sim.addPlayer(game, 4, 'green');
  assert.equal(game.startsAt, game.time + 10);
  frames(game, 599);
  assert.equal(game.phase, 'countdown');
  frames(game, 1);
  assert.equal(game.phase, 'playing');
  frames(game, 3, { 2: 'left' });
  assert.ok(p2.x < initialX);
});

test('connectivity can cancel and restart countdown with identities reserved', () => {
  const game = Sim.createGame(rules);
  Sim.addPlayer(game, 1, 'white');
  Sim.addPlayer(game, 2, 'black');
  frames(game, 300);
  Sim.setConnectedCount(game, 1);
  assert.equal(game.phase, 'practice');
  assert.equal(game.startsAt, null);
  frames(game, 40);
  Sim.setConnectedCount(game, 2);
  assert.equal(game.phase, 'countdown');
  assert.equal(game.startsAt, game.time + 10);
  const deadline = game.startsAt;
  frames(game, 50);
  Sim.setConnectedCount(game, 2);
  assert.equal(game.startsAt, deadline);
});

test('late joins cannot enter or act in a running or finished battle', () => {
  const game = freshBattle();
  Sim.act(game, 1, 'bomb');
  assert.equal(Sim.addPlayer(game, 3, 'blue'), null);
  Sim.act(game, 3, 'bomb');
  assert.equal(game.phase, 'playing');
  assert.equal(game.bombs.length, 1);
  assert.deepEqual(game.players.map(p => p.id), [1, 2]);
  Sim.removePlayer(game, 1);
  assert.equal(game.phase, 'finished');
  assert.equal(Sim.addPlayer(game, 3, 'blue'), null);
});

test('bomb ownership, overlap and movement prediction stay independent across slots', () => {
  const game = freshBattle();
  const [p1, p2] = game.players;
  p2.x = p1.x; p2.y = p1.y;
  Sim.act(game, 1, 'bomb');
  const b = game.bombs[0];
  assert.deepEqual(b.passIds, [1, 2]);
  frames(game, 14, { 2: 'right' });
  assert.deepEqual(b.passIds, [1]);
  assert.equal(b.liftable, true);
  const frozen = structuredClone(game);
  const predicted = structuredClone(p2);
  Sim.predictMove(game, predicted, 'left', 20 * step);
  assert.deepEqual(game, frozen);
  frames(game, 20, { 2: 'left' });
  assert.equal(p2.x, predicted.x);
  assert.ok(p2.x >= 65 && p1.x === 50);
  p2.capacity = 1;
  Sim.act(game, 2, 'bomb');
  assert.deepEqual(game.bombs.map(bomb => bomb.owner), [1, 2]);
});

function plantInClearing() {
  const game = freshBattle();
  for (let r = 3; r <= 7; r++) game.map[r].fill(0, 5, 10);
  const player = game.players[0];
  Object.assign(player, { x: 150, y: 110, kick: 1 });
  Sim.act(game, player.id, 'bomb');
  return { game, player, bomb: game.bombs[0] };
}

test('a kicked bomb finishes its current tile and warns for 200 ms before its own fuse detonates', () => {
  const { game, player, bomb } = plantInClearing();
  game.map[5].fill(0, 5, 13);
  player.x = 110;
  Object.assign(bomb, { end: game.time + .04, slide: { c: 8, r: 5, dx: 1, dy: 0, f: .25 } });
  const preview = Sim.predictRoll(game, bomb, bomb.slide, 2);
  assert.deepEqual([preview.c, preview.r, preview.slide], [8, 5, null]);
  assert.ok(preview.stoppedAt > game.time);
  frames(game, 3);
  assert.ok(game.time > bomb.end && bomb.slide, 'the expired fuse waits for the tile center');
  assert.ok(game.bombs.includes(bomb));
  frames(game, 4);
  assert.deepEqual([bomb.c, bomb.r, bomb.slide], [8, 5, null]);
  assert.ok(Math.abs(bomb.end - bomb.stoppedAt - .2) < 1e-8);
  assert.equal(game.fire.length, 0);
  frames(game, 11);
  assert.ok(game.bombs.includes(bomb));
  frames(game, 1);
  assert.equal(game.bombs.length, 0);
  assert.deepEqual(game.fire[0].origins, [{ c: 8, r: 5 }]);
});

test('an unrelated blast can chain a rolling bomb on the same tick, even after its own fuse has run out', () => {
  const { game, player, bomb } = plantInClearing();
  game.map[5].fill(0, 5, 13);
  Object.assign(bomb, { end: game.time + .005, slide: { c: 8, r: 5, dx: 1, dy: 0, f: .15 } });
  player.x = 130;
  Sim.act(game, 1, 'bomb');
  const trigger = game.bombs[1];
  trigger.end = game.time + .005;
  const tick = game.time + step;
  frames(game, 1);
  assert.equal(game.bombs.length, 0);
  assert.equal(game.fire.length, 1);
  assert.equal(game.fire[0].born, tick);
  assert.deepEqual(game.fire[0].origins, [{ c: 6, r: 5 }, { c: 7, r: 5 }]);
  assert.equal(bomb.stoppedAt, undefined);
});

test('a bomb that meets a wall near the end still warns and can be punched during the warning', () => {
  const { game, player, bomb } = plantInClearing();
  game.map[5][9] = 1;
  player.x = 110;
  Object.assign(bomb, { end: game.time + .07, moveGrace: true, slide: { c: 8, r: 5, dx: 1, dy: 0, f: .9 } });
  frames(game, 1);
  assert.equal(bomb.stoppedAt, game.time);
  assert.ok(Math.abs(bomb.end - game.time - .2) < 1e-8);
  Object.assign(player, { x: 155, dir: 'right', punch: 1 });
  assert.equal(Sim.predictKick(game, player, 'right'), null, 'the warning cannot be extended by repeated kicks');
  const deadline = bomb.end;
  assert.equal(Sim.act(game, 1, 'punch'), bomb);
  assert.equal(bomb.air.kind, 'punch');
  assert.equal(bomb.stoppedAt, undefined);
  assert.equal(bomb.end, deadline);
});

test('stepping into the next tile and immediately reversing kicks a freshly planted bomb from every side', () => {
  for (const [away, back, dx, dy] of [['right', 'left', -1, 0], ['left', 'right', 1, 0],
    ['up', 'down', 0, 1], ['down', 'up', 0, -1]]) {
    const { game, player, bomb } = plantInClearing();
    frames(game, 9, { 1: away }); // ~11 px from center; feet still overlap the planted tile.
    assert.ok(bomb.passIds.includes(1));
    assert.ok(!bomb.slide, 'walking off the planted tile never kicks the bomb');
    const x = player.x, y = player.y;
    frames(game, 1, { 1: back });
    assert.deepEqual([bomb.slide?.dx, bomb.slide?.dy], [dx, dy]);
    frames(game, 1, { 1: away });
    assert.ok((x - player.x) * dx + (y - player.y) * dy > 0, 'the kicker can still step away immediately');
    frames(game, 10);
    assert.deepEqual([bomb.c, bomb.r], [7 + dx, 5 + dy]);
    assert.equal(game.events.filter(e => e.type === 'kick').length, 1);
  }
});

test('same-lane kicks work off center and at full speed, while obstacles, missing boots and diagonal grazes still prevent kicks', () => {
  for (const [offset, speed, startX] of [[8.5, 1, 166], [0, 8, 167]]) {
    const { game, player, bomb } = plantInClearing();
    Object.assign(player, { x: startX, y: 110 + offset, speed });
    frames(game, 1, { 1: 'left' });
    assert.equal(bomb.slide?.dx, -1);
  }
  for (const blockedBy of ['wall', 'bush', 'other player', 'other bomb', 'no boots', 'diagonal graze']) {
    const { game, player, bomb } = plantInClearing();
    frames(game, 9, { 1: 'right' });
    if (blockedBy === 'wall' || blockedBy === 'bush') game.map[5][6] = blockedBy === 'wall' ? 1 : 2;
    if (blockedBy === 'other player') Object.assign(game.players[1], { x: 130, y: 110 });
    if (blockedBy === 'other bomb') {
      Object.assign(game.players[1], { x: 130, y: 110 });
      Sim.act(game, 2, 'bomb');
      Object.assign(game.players[1], { x: 370, y: 230 });
    }
    if (blockedBy === 'no boots') player.kick = 0;
    if (blockedBy === 'diagonal graze') player.y = 121;
    frames(game, 1, { 1: 'left' });
    assert.ok(!bomb.slide, blockedBy);
  }
});

test('rolling prediction advances from partial progress across tiles like the server without changing the snapshot', () => {
  const { game, bomb } = plantInClearing();
  game.map[5].fill(0, 7, 13);
  frames(game, 9, { 1: 'left' });
  frames(game, 1, { 1: 'right' });
  frames(game, 3);
  assert.ok(bomb.slide.f > 0 && bomb.slide.f < 1);
  game.loot.push({ c: 8, r: 5, item: 1, visibleAt: game.time });
  const snapshot = structuredClone(game);
  const predicted = Sim.predictRoll(game, bomb, bomb.slide, 21 * step * Sim.SLIDE_TILES_PER_SECOND);
  assert.deepEqual(game, snapshot, 'forecast does not move a real bomb, crush loot or emit an event');
  assert.notEqual(predicted, bomb);
  assert.notEqual(predicted.slide, bomb.slide);
  assert.deepEqual(Sim.predictRoll(game, bomb, bomb.slide, 0), bomb);
  frames(game, 21);
  assert.ok(bomb.c >= 9);
  assert.deepEqual([predicted.c, predicted.r, predicted.slide.c, predicted.slide.r], [bomb.c, bomb.r, bomb.slide.c, bomb.slide.r]);
  assert.ok(Math.abs(predicted.slide.f - bomb.slide.f) < 1e-9);
  assert.equal(game.loot.length, 0, 'the authoritative roll still crushes the pickup');
});

test('a kicked bomb crushes a pickup as its center crosses into the tile', () => {
  const { game, bomb } = plantInClearing();
  game.loot.push({ c: 8, r: 5, item: 1, visibleAt: game.time });
  frames(game, 9, { 1: 'left' });
  frames(game, 1, { 1: 'right' });
  frames(game, 4);
  assert.ok(bomb.slide.f < .5);
  assert.equal(game.loot.length, 1);
  frames(game, 1);
  assert.ok(bomb.slide.f > .5 && bomb.slide.f < 1);
  assert.equal(game.loot.length, 0);
  assert.equal(game.fire.length, 0);
});

test('rolling prediction honors its committed tile and checks every next tile for current obstacles', () => {
  const blocks = [
    ['rock', g => { g.map[5][9] = 1; }],
    ['bush', g => { g.map[5][9] = 2; }],
    ['burning bush', g => { g.map[5][9] = 3; }],
    ['overlapping live player', g => { Object.assign(g.players[1], { x: 202, y: 110 }); }],
    ['ground bomb', g => { g.bombs.push({ c: 9, r: 5 }); }],
    ['reserved destination', g => { g.bombs.push({ c: 9, r: 6, slide: { c: 9, r: 5, dx: 0, dy: -1, f: .2 } }); }],
  ];
  for (const [name, block] of blocks) {
    const { game, bomb } = plantInClearing();
    const slide = { c: 8, r: 5, dx: 1, dy: 0, f: .25 };
    game.map[5][8] = 1; // A committed segment is never rechecked mid-slide.
    block(game);
    const snapshot = structuredClone(game);
    const view = Sim.predictRoll(game, bomb, slide, 4);
    assert.deepEqual([view.c, view.r, view.slide], [8, 5, null], name);
    assert.deepEqual(game, snapshot);
    assert.equal(slide.f, .25, 'the supplied provisional segment remains unchanged');
  }
  const { game, bomb } = plantInClearing();
  game.map[5][10] = 1;
  Object.assign(game.players[1], { x: 190, y: 110, life: 0 });
  game.bombs.push({ c: 9, r: 5, air: { kind: 'throw' } });
  const next = Sim.predictRoll(game, bomb, { c: 8, r: 5, dx: 1, dy: 0, f: 0 }, 3);
  assert.deepEqual([next.c, next.r, next.slide], [9, 5, null], 'airborne bombs and eliminated players leave the lane open');
});

test('simultaneous final hits draw, single survivor wins, and a cleared map is still playable in versus', () => {
  for (const [lives, result, winner] of [[[1, 1], 'draw', null], [[1, 2], 'winner', 2]]) {
    const game = freshBattle();
    for (const row of game.map) for (let i = 0; i < row.length; i++) if (row[i] === 2) row[i] = 0;
    frames(game, 1);
    assert.equal(game.result, null);
    for (const [index, p] of game.players.entries()) {
      p.x = 50; p.y = 30; p.life = lives[index];
    }
    Sim.act(game, 1, 'bomb');
    frames(game, 151);
    assert.equal(game.phase, 'finished');
    assert.equal(game.result, result);
    assert.equal(game.winner, winner);
  }
});

test('forfeiting releases bomb ownership and awards the last living opponent', () => {
  const game = freshBattle(3);
  Sim.act(game, 1, 'bomb');
  Sim.removePlayer(game, 1);
  assert.equal(game.bombs[0].owner, null);
  assert.equal(game.phase, 'playing');
  Sim.removePlayer(game, 3);
  assert.equal(game.result, 'winner');
  assert.equal(game.winner, 2);
});

test('the round draws when both last players forfeit on the same tick', () => {
  const game = freshBattle();
  Sim.removePlayers(game, [1, 2]);
  assert.equal(game.result, 'draw');
  assert.equal(game.winner, null);
});

test('thrown and punched bombs retain their fuse and ownership while traveling', () => {
  const game = freshBattle();
  const [p1, p2] = game.players;
  p1.glove = 1; p1.dir = 'right';
  Sim.act(game, 1, 'bomb');
  const thrown = game.bombs[0];
  const fuse = thrown.end;
  Sim.act(game, 1, 'bomb');
  assert.equal(thrown.air.kind, 'throw');
  assert.equal(thrown.air.toC, 8);
  frames(game, 24);
  assert.equal(thrown.air, null);
  assert.equal(thrown.c, 8);
  assert.equal(thrown.end, fuse);
  p2.x = 150; p2.y = 30; p2.dir = 'right'; p2.punch = 1;
  game.map[1][11] = 2;
  game.map[1][12] = 0;
  Sim.act(game, 2, 'punch');
  assert.equal(thrown.air.kind, 'punch');
  assert.equal(thrown.owner, 1);
  assert.equal(thrown.end, fuse + .15);
  frames(game, 22);
  assert.equal(thrown.air.laps, 1);
  frames(game, 8);
  assert.equal(thrown.c, 12);
  assert.equal(thrown.air, null);
  assert.equal(thrown.end, fuse + .15, 'punches get their existing movement grace only');
});

test('a thrown bomb crushes its landing pickup and leaves pickups it flies over', () => {
  const game = freshBattle();
  Object.assign(game.players[0], { glove: 1, dir: 'right' });
  game.map[1][5] = 0;
  const over = { c: 5, r: 1, item: 1, visibleAt: game.time };
  const landing = { c: 8, r: 1, item: 2, visibleAt: game.time };
  game.loot.push(over, landing);
  Sim.act(game, 1, 'bomb');
  const tossed = Sim.act(game, 1, 'bomb');
  frames(game, 21);
  assert.ok(tossed.air);
  assert.deepEqual(game.loot, [over, landing]);
  frames(game, 1);
  assert.deepEqual([tossed.c, tossed.r, tossed.air], [8, 1, null]);
  assert.deepEqual(game.loot, [over]);
  assert.equal(game.itemBurns.length, 0);
});

test('a late throw refunds 50 ms per terrain bounce up to the initial arc', () => {
  const game = freshBattle();
  Object.assign(game.players[0], { glove: 1, dir: 'right' });
  game.map[1].fill(1, 8, 18);
  game.map[1].splice(8, 3, 2, 1, 3); // A bush, a rock, then a burning bush.
  game.map[1][18] = 0;
  Sim.act(game, 1, 'bomb');
  const bomb = game.bombs[0], fuse = bomb.end;
  frames(game, 132);
  const remainingAtRelease = fuse - game.time;
  assert.ok(Math.abs(remainingAtRelease - .3) < 1e-9);
  Sim.act(game, 1, 'bomb');
  frames(game, 21);
  assert.equal(bomb.end, fuse);

  let hops = 0;
  for (let i = 0; i < 100 && bomb.air; i++) {
    frames(game, 1);
    if (!bomb.air || bomb.air.laps === hops) continue;
    assert.equal(bomb.air.laps, ++hops);
    const expected = fuse + hops * .12 + Math.min(.36, hops * .05);
    assert.ok(Math.abs(bomb.end - expected) < 1e-9);
  }
  assert.equal(hops, 10);
  assert.deepEqual([bomb.air, bomb.c, bomb.r], [null, 18, 1]);
  assert.ok(game.bombs.includes(bomb));
  const remainingAtLanding = bomb.end - game.time;
  assert.ok(remainingAtLanding <= remainingAtRelease + 1e-9);
  assert.ok(remainingAtLanding >= remainingAtRelease - step);
  while (game.time + step < bomb.end - 1e-8) frames(game, 1);
  assert.ok(game.bombs.includes(bomb));
  frames(game, 1);
  assert.equal(game.bombs.length, 0);
  assert.equal(game.fire[0].born, game.time);
});

test('a throw wraps along its launch lane until an in-lane tile opens, in all four directions', () => {
  for (const [dir, dx, dy] of [['right', 1, 0], ['left', -1, 0], ['down', 0, 1], ['up', 0, -1]]) {
    const game = freshBattle(3);
    const [thrower, target, bystander] = game.players;
    const length = dx ? game.map[0].length : game.map.length;
    const lane = distance => {
      const along = ((5 + (dx || dy) * distance) % length + length) % length;
      return dx ? [along, 5] : [5, along];
    };
    for (let i = 0; i < length; i++) {
      const [c, r] = lane(i);
      game.map[r][c] = i % 2 ? 1 : 2;
    }
    game.map[5][5] = 0;
    Object.assign(thrower, { x: 110, y: 110, dir, glove: 1 });
    Sim.act(game, 1, 'bomb');
    const thrown = Sim.act(game, 1, 'bomb');
    Sim.act(game, 1, 'bomb'); // The source is clear terrain but occupied when the throw returns.
    game.bombs[1].end += 30;
    const [goalC, goalR] = lane(2);
    const neighborC = goalC + Math.abs(dy), neighborR = goalR + Math.abs(dx);
    game.map[neighborR][neighborC] = 0;
    Object.assign(bystander, { x: (neighborC + .5) * 20, y: (neighborR + .5) * 20 });
    const circuits = 3;
    const initialFuse = thrown.end;
    let hops = 0, terrainHops = 0, expectedFuse = initialFuse;
    for (let i = 0; i < 720 && thrown.air; i++) {
      if (hops === circuits * length && game.map[goalR][goalC] !== 0) {
        game.map[goalR][goalC] = 0;
        Object.assign(target, { x: (goalC + .5) * 20, y: (goalR + .5) * 20 });
      }
      frames(game, 1);
      const air = thrown.air;
      if (!air) break;
      assert.deepEqual([air.dx, air.dy], [dx, dy]);
      if (air.laps === hops) continue;
      const [c, r] = lane(6 + hops);
      assert.deepEqual([air.c, air.r, air.toC, air.toR], [c, r, c + dx, r + dy], dir);
      if (game.map[r][c] !== 0) terrainHops++;
      expectedFuse = initialFuse + terrainHops * .12 + Math.min(.36, terrainHops * .05);
      assert.ok(Math.abs(thrown.end - expectedFuse) < 1e-9, 'only terrain hops add fuse');
      assert.equal(air.laps, ++hops);
    }
    assert.ok(hops >= circuits * length, dir + ' left its lane before it opened');
    assert.deepEqual([thrown.air, thrown.c, thrown.r], [null, goalC, goalR]);
    assert.ok(Math.abs(thrown.end - expectedFuse) < 1e-9, 'landing adds no fuse');
    assert.deepEqual([target.life, target.stun, bystander.stun], [3, game.time + .25, 0]);
  }
});

test('a punched bomb can still use the nearest legal tile after a blocked circuit', () => {
  const game = freshBattle();
  const puncher = game.players[1];
  game.map[1].fill(1);
  game.map[1][2] = game.map[1][3] = 0;
  Object.assign(puncher, { x: 70, y: 30, dir: 'left', punch: 1 });
  Sim.act(game, 1, 'bomb');
  const punched = Sim.act(game, 2, 'punch');
  Sim.act(game, 1, 'bomb');
  Sim.act(game, 2, 'bomb');
  for (const b of game.bombs.slice(1)) b.end += 30;
  const fuse = punched.end;
  frames(game, 172);
  assert.equal(punched.air.laps, game.map[0].length);
  frames(game, 1);
  assert.equal(punched.air, null);
  assert.notEqual(punched.r, 1);
  assert.equal(punched.end, fuse);
  assert.deepEqual(game.fire[0].origins, [{ c: punched.c, r: punched.r }]);
});

test('rapid plant and throw inputs preserve each detonation through a bounce and chain', () => {
  const game = freshBattle();
  Object.assign(game.players[0], { glove: 1, dir: 'right' });
  for (let i = 0; i < 4; i++) Sim.act(game, 1, 'bomb');
  assert.deepEqual(game.bombs.map(b => b.air.kind), ['throw', 'throw']);
  frames(game, 30);
  assert.deepEqual(game.bombs.map(b => [b.c, b.r, b.air]), [[8, 1, null], [9, 1, null]]);
  frames(game, 121);
  assert.deepEqual(game.bombs, []);
  assert.equal(game.fire.length, 1);
  const wave = game.fire[0];
  assert.deepEqual(wave.origins, [{ c: 8, r: 1 }, { c: 9, r: 1 }]);
  assert.deepEqual(game.events.filter(e => e.type === 'blast').map(e => [e.id, e.time]), [[wave.id, wave.born]]);
  for (const { c, r } of wave.origins) {
    assert.ok(wave.tiles.some(t => t.c === c && t.r === r && t.kind === 'center'));
  }
});

test('a thrown bomb landing on a player locks movement and punch for 250 ms', () => {
  const game = freshBattle(3);
  const [thrower, target, helper] = game.players;
  Object.assign(thrower, { glove: 1, dir: 'right' });
  Object.assign(target, { x: 170, y: 30, punch: 1, dir: 'right' });
  Object.assign(helper, { x: 190, y: 30 });
  Sim.act(game, helper.id, 'bomb');
  const adjacentBomb = game.bombs[0];
  Sim.act(game, thrower.id, 'bomb');
  Sim.act(game, thrower.id, 'bomb');
  frames(game, 22);
  assert.equal(target.stunStartedAt, game.time);
  assert.equal(target.stun, game.time + .25);
  assert.equal(target.life, 3);
  assert.equal(target.safe, 0);

  frames(game, 14, { 2: 'right' });
  Sim.act(game, target.id, 'punch');
  assert.equal(target.x, 170);
  assert.ok(!adjacentBomb.air);
  frames(game, 2, { 2: 'right' });
  Sim.act(game, target.id, 'punch');
  assert.ok(target.x > 170);
  assert.equal(adjacentBomb.air.kind, 'punch');
});

test('a punched bomb can damage its landing target while they are still dizzy', () => {
  const game = freshBattle();
  const [puncher, target] = game.players;
  Object.assign(puncher, { x: 190, y: 30, punch: 1, dir: 'right' });
  Object.assign(target, { x: 250, y: 30 });
  Sim.act(game, puncher.id, 'bomb');
  frames(game, 128); // Leave enough fuse to land and explode before the dizziness ends.
  puncher.x = 170;
  Sim.act(game, puncher.id, 'punch');
  frames(game, 22);
  const impactStun = target.stun;
  assert.equal(target.stunStartedAt, game.time);
  assert.equal(impactStun, game.time + .25);
  assert.equal(target.life, 3);
  assert.equal(target.safe, 0);
  frames(game, 10);
  assert.ok(game.time < impactStun);
  assert.equal(target.life, 2);
  assert.equal(target.stunStartedAt, game.fire[0].born);
  assert.equal(target.stun, target.stunStartedAt + 1.15);
});

test('a later head impact preserves the longer remaining explosion stun and damage immunity', () => {
  const game = freshBattle();
  const [thrower, target] = game.players;
  Object.assign(thrower, { glove: 1, dir: 'right' });
  Object.assign(target, { x: 170, y: 30 });
  Sim.act(game, target.id, 'bomb');
  frames(game, 151);
  const { stunStartedAt, stun, safe } = target;
  assert.equal(stun, stunStartedAt + 1.15);
  frames(game, 15);
  Sim.act(game, thrower.id, 'bomb');
  Sim.act(game, thrower.id, 'bomb');
  frames(game, 22);
  assert.equal(game.bombs[0].air, null);
  assert.equal(game.bombs[0].c, 8);
  assert.ok(game.time + .25 < stun);
  assert.deepEqual([target.stunStartedAt, target.stun, target.safe, target.life], [stunStartedAt, stun, safe, 2]);
});

test('a blocked landing hops without stunning until it settles on a living player’s center tile', () => {
  const game = freshBattle(4);
  const [thrower, nearby, target, eliminated] = game.players;
  Object.assign(thrower, { glove: 1, dir: 'right' });
  Object.assign(nearby, { x: 179, y: 30 });  // Center in column 8, body overlapping column 9.
  Object.assign(target, { x: 190, y: 30 });
  Object.assign(eliminated, { x: 190, y: 30, life: 0 });
  Sim.act(game, nearby.id, 'bomb'); // Occupies the first landing tile, column 8.
  Sim.act(game, thrower.id, 'bomb');
  Sim.act(game, thrower.id, 'bomb');
  const thrown = game.bombs.find(b => b.owner === thrower.id);
  const fuse = thrown.end;
  frames(game, 22);
  assert.equal(thrown.air.laps, 1);
  assert.equal(nearby.stun, 0);
  assert.equal(target.stun, 0);
  frames(game, 8);
  assert.equal(thrown.air, null);
  assert.equal(thrown.c, 9);
  assert.equal(thrown.end, fuse, 'the obstructing bomb and the open landing tile add no time');
  assert.ok(target.stun > game.time);
  assert.equal(nearby.stun, 0);
  assert.equal(eliminated.stun, 0);
});

test('a chained explosion merges its waves, damages both players, and keeps burning bushes solid', () => {
  const game = freshBattle();
  const [p1, p2] = game.players;
  p2.x = 70; p2.y = 30;
  Sim.act(game, 1, 'bomb');
  Sim.act(game, 2, 'bomb');
  game.bombs[0].end = game.time;
  frames(game, 1);
  assert.equal(game.fire.length, 1);
  assert.equal(game.fire[0].origins.length, 2);
  assert.equal(game.bombs.length, 0);
  assert.equal(p1.life, 2);
  assert.equal(p2.life, 2);
  assert.equal(game.map[1][4], 3);
  frames(game, 30);
  assert.equal(game.map[1][4], 0);
});

test('a pickup stops a chain after burning its tile and protects the bomber behind it', () => {
  const game = freshBattle();
  game.map[5].fill(0, 3, 14);
  Object.assign(game.players[0], { x: 170, y: 110 });
  Object.assign(game.players[1], { x: 190, y: 110 });
  game.loot.push({ c: 8, r: 5, item: 1, visibleAt: game.time });
  for (const [c, end] of [[4, game.time], [6, game.time + 1], [11, game.time + 1]]) {
    game.bombs.push({ id: game.nextBombId++, c, r: 5, range: 6, end, passIds: [] });
  }
  frames(game, 1);
  assert.deepEqual(game.fire[0].origins, [{ c: 4, r: 5 }, { c: 6, r: 5 }]);
  assert.deepEqual(game.bombs.map(b => b.c), [11]);
  assert.ok(game.fire[0].tiles.some(z => z.c === 8 && z.r === 5 && z.kind === 'end'));
  assert.ok(!game.fire[0].tiles.some(z => z.r === 5 && z.c > 8));
  assert.deepEqual(game.itemBurns, [{ c: 8, r: 5, born: game.time }]);
  assert.ok(!game.loot.some(item => item.c === 8 && item.r === 5));
  assert.deepEqual(game.players.map(p => p.life), [2, 3]);
});

test('two blasts on the same tick share a shield and a later blast reaches through it', () => {
  const game = freshBattle();
  game.map[5].fill(0, 3, 13);
  for (let r = 2; r <= 7; r++) game.map[r][7] = 0;
  Object.assign(game.players[0], { x: 190, y: 110 });
  Object.assign(game.players[1], { x: 150, y: 150 });
  game.loot.push({ c: 7, r: 5, item: 12, visibleAt: game.time });
  for (const [c, r] of [[4,5],[7,2]]) {
    game.bombs.push({ id: game.nextBombId++, c, r, range: 6, end: game.time, passIds: [] });
  }
  frames(game, 1);
  assert.equal(game.fire.length, 2);
  assert.equal(game.itemBurns.length, 1);
  assert.deepEqual(game.players.map(p => p.life), [3, 3]);
  game.bombs.push({ id: game.nextBombId++, c: 4, r: 5, range: 6, end: game.time, passIds: [] });
  frames(game, 1);
  assert.equal(game.players[0].life, 2);
  assert.equal(game.itemBurns.length, 1);
});

test('a bomb on the pickup tile can still be hit by the blast', () => {
  const game = freshBattle();
  game.map[5].fill(0, 3, 12);
  game.loot.push({ c: 8, r: 5, item: 1, visibleAt: game.time });
  for (const [c, end] of [[8, game.time + 1], [4, game.time]]) {
    game.bombs.push({ id: game.nextBombId++, c, r: 5, range: 6, end, passIds: [] });
  }
  frames(game, 1);
  assert.deepEqual(game.fire[0].origins, [{ c: 4, r: 5 }, { c: 8, r: 5 }]);
  assert.equal(game.bombs.length, 0);
  assert.equal(game.itemBurns.length, 1);
});

test('a pickup still in the air does not shield the tiles beneath it', () => {
  const game = freshBattle();
  game.map[5].fill(0, 3, 12);
  Object.assign(game.players[0], { x: 190, y: 110 });
  const airborne = { c: 7, r: 5, item: 3, visibleAt: game.time + .55, scatter: { c: 5, r: 5, startAt: game.time } };
  game.loot.push(airborne);
  game.bombs.push({ id: game.nextBombId++, c: 4, r: 5, range: 6, end: game.time, passIds: [] });
  frames(game, 1);
  assert.equal(game.players[0].life, 2);
  assert.deepEqual(game.loot, [airborne]);
  assert.equal(game.itemBurns.length, 0);
});
