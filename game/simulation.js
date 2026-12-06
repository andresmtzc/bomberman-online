// Shared by the authoritative server and the browser's local movement predictor.
(function (root, build) {
  const api = build();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BomberSim = api;
})(globalThis, function () {
  'use strict';

  const T = 20, FUSE = 2.5, FLAME = .57, ACTIVE = .36;
  const BLAST_STUN = 1.15, HEAD_STUN = .25, HOP_TIME = .12;
  const AIR_ARC_TIME = .36, THROW_HOP_REFUND = .05;
  const SPEED = 74, SKATE_BOOST = 11, BODY = 5, CORNER = 11, SLIDE = 142;
  const INTERIOR_CORNER = 16, TOUCH_INTERIOR_CORNER = 18;
  const TOUCH_ROUND_SPEED_LIMIT = 6;
  const MOVE_FUSE_GRACE = .15, KICK_STOP_SECONDS = .2;
  const SLIDE_RATE = SLIDE / T;
  const BUSH_BURNING = 3, BUSH_CLEAR = .4;
  const DIR = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  const SPAWNS = [[2, 1], [18, 11], [18, 1], [2, 11], [10, 1], [10, 11]];
  const SLOTS = SPAWNS.map((_, i) => i + 1);
  const COLORS = ['white', 'black', 'green', 'blue', 'yellow', 'red', 'purple', 'orange'];
  const COUNTDOWN = 10;
  const CENTER_BUSHES = 10;
  const HURRY_AFTER = 90, HURRY_WARNING = 2, ROCK_INTERVAL = .45;
  const ROCK_SHADOW_SECONDS = .85;
  const KO_FRAMES = 7, KO_FRAME_SECONDS = 2 / 30;
  const STARTING_STATS = { capacity: 2, range: 2, speed: 1, kick: 0, punch: 0, glove: 0 };
  const BEGINNER_CAPS = Object.freeze({ capacity: 4, speed: 4, range: 6 });
  const levelRules = new WeakMap();
  const ITEM = {
    1: { key: 'range', max: 8, name: 'Flame +1' },
    2: { key: 'capacity', max: 8, name: 'Bomb capacity +1' },
    3: { key: 'speed', max: 8, name: 'Speed +1' },
    12: { key: 'kick', max: 1, name: 'Bomb Kick unlocked' },
    101: { key: 'glove', max: 1, name: 'Power Glove unlocked' },
    102: { key: 'punch', max: 1, name: 'Punch unlocked' },
  };
  const STANDARD_CAPS = Object.freeze({ capacity: ITEM[2].max, speed: ITEM[3].max, range: ITEM[1].max });

  function roundCaps(game) {
    return game.beginnerCaps ? BEGINNER_CAPS : STANDARD_CAPS;
  }

  function createGame(rules, random) {
    const game = {
      map: rules.map.map(row => row.map(cell => cell === 65535 ? 0 : cell)),
      time: 0, players: [], bombs: [], fire: [], debris: [], loot: [], itemBurns: [], events: [],
      mode: 'practice', phase: 'practice', startsAt: null, connectedCount: 0, beginnerCaps: false,
      result: null, winner: null, winnerTeam: null, winnerColor: null, teamMode: false, nextBombId: 1, nextEventId: 1,
      hurryAt: HURRY_AFTER, rush: null,
    };
    const details = { rules, random, rockRoute: spiralRoute(game.map), nextRock: 0, pairCount: 0, finishes: new Map() };
    levelRules.set(game, random ? prepareLayout(game, details) : details);
    return game;
  }

  function spiralRoute(map) {
    const route = [];
    function add(c, r) {
      if (map[r][c] !== 1) route.push({ c, r });
    }
    for (let left = 2, right = map[0].length - 3, top = 1, bottom = map.length - 2;
      left <= right && top <= bottom; left++, right--, top++, bottom--) {
      for (let r = bottom; r >= top; r--) add(left, r);
      for (let c = left + 1; c <= right; c++) add(c, top);
      if (right > left) for (let r = top + 1; r <= bottom; r++) add(right, r);
      if (bottom > top) for (let c = right - 1; c > left; c--) add(c, bottom);
    }
    return route;
  }

  function shuffle(values, random) {
    for (let i = values.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [values[i], values[j]] = [values[j], values[i]];
    }
    return values;
  }

  function prepareLayout(game, details) {
    const { rules, random } = details;
    const map = game.map;
    const lastRow = map.length - 1, lastCol = map[0].length - 1;
    const itemMap = map.map(row => row.map(() => 0));
    const items = [];
    let bushCount = 0;
    for (let r = 0; r <= lastRow; r++) for (let c = 0; c <= lastCol; c++) {
      if (map[r][c] !== 2) continue;
      bushCount++;
      map[r][c] = 0;
      if (ITEM[rules.itemMap[r][c]]) items.push(rules.itemMap[r][c]);
    }

    // Mirror the cover and leave an elbow at each spawn so players can shelter
    // from their first bomb. The center spawns turn at the third row.
    const pocket = new Set(['2,1', '3,1', '2,2', '2,3', '3,3', '9,1', '9,3']);
    const starters = shuffle([[4, 1], [2, 4], [4, 3]], random);
    const [starterC, starterR] = starters[0];
    const quadrants = [[], [], [], []], centerPairs = [];
    function mirrors(c, r) {
      return [[c, r], [lastCol - c, lastRow - r], [lastCol - c, r], [c, lastRow - r]];
    }
    const cornerGroups = [];
    for (let r = 1; r < lastRow / 2; r++) for (let c = 1; c < lastCol / 2; c++) {
      if (map[r][c] || pocket.has(c + ',' + r) || (c === starterC && r === starterR)) continue;
      cornerGroups.push(mirrors(c, r));
    }
    const centerStarters = [[lastCol / 2, 4], [lastCol / 2, lastRow - 4]];
    for (let r = 5; r < lastRow / 2; r++) {
      const c = lastCol / 2;
      if (!map[r][c]) centerPairs.push([[c, r], [c, lastRow - r]]);
    }
    for (let c = 1; c < lastCol / 2; c++) {
      const r = lastRow / 2;
      if (!map[r][c]) centerPairs.push([[c, r], [lastCol - c, r]]);
    }
    const groups = shuffle(cornerGroups, random).slice(0, (bushCount - CENTER_BUSHES) / 4 - 1);
    for (const group of groups) group.forEach(([c, r], i) => {
      map[r][c] = 2;
      quadrants[i].push([c, r]);
    });
    const centerBushes = shuffle(centerPairs, random).slice(0, (CENTER_BUSHES - centerStarters.length) / 2).flat();
    for (const [c, r] of centerBushes) map[r][c] = 2;

    const basics = [1, 2, 3];
    const starterItem = shuffle(basics.slice(), random)[0];
    for (const [c, r] of [...mirrors(starterC, starterR), ...centerStarters]) {
      map[r][c] = 2;
      itemMap[r][c] = starterItem;
      items.splice(items.indexOf(starterItem), 1);
    }
    let quadrant = 0;
    quadrants.forEach(cells => shuffle(cells, random));
    for (const item of basics) for (const value of items) {
      if (value !== item) continue;
      const [c, r] = quadrants[quadrant++ % quadrants.length].pop();
      itemMap[r][c] = item;
    }
    const scarceSpots = shuffledRareSpots(map, centerBushes, random);
    for (const item of items) {
      if (basics.includes(item)) continue;
      const [c, r] = scarceSpots.shift();
      itemMap[r][c] = item;
    }
    return { ...details, itemMap, corners: [...shuffle(SLOTS.slice(0, 4), random), ...shuffle(SLOTS.slice(4), random)],
      colors: shuffle(COLORS.slice(), random) };
  }

  function shuffledRareSpots(map, candidates, random) {
    // Keep the special abilities away from the six opening pockets. Each
    // expansion into a bush costs a bomb, while a path of grass is free.
    const costs = map.map(row => row.map(() => Infinity));
    const directions = Object.values(DIR);
    let frontier = SPAWNS.slice();
    for (const [c, r] of frontier) costs[r][c] = 0;
    for (let cost = 0; frontier.length; cost++) {
      const next = [];
      for (const [c, r] of frontier) {
        if (costs[r][c] !== cost) continue;
        for (const [dx, dy] of directions) {
          const x = c + dx, y = r + dy, tile = map[y]?.[x];
          if (tile === undefined || tile === 1) continue;
          const steps = cost + Number(tile === 2);
          if (costs[y][x] <= steps) continue;
          costs[y][x] = steps;
          (tile === 2 ? next : frontier).push([x, y]);
        }
      }
      frontier = next;
    }
    const sorted = shuffle(candidates.slice(), random);
    const separated = sorted.filter(([c, r]) => costs[r][c] >= 2);
    const best = separated.length >= 3 ? separated : sorted.sort((a, b) => costs[b[1]][b[0]] - costs[a[1]][a[0]]);
    const spaced = [];
    for (const point of best) {
      if (spaced.every(other => Math.abs(other[0] - point[0]) + Math.abs(other[1] - point[1]) >= 4)) spaced.push(point);
    }
    return [...spaced, ...best.filter(point => !spaced.includes(point))];
  }

  function cue(game, type, playerId = null, bombId) {
    const id = game.nextEventId++;
    const event = { id, type, playerId, time: game.time };
    if (bombId !== undefined) event.bombId = bombId;
    game.events.push(event);
    return id;
  }

  const tile = (x, y) => [Math.floor(x / T), Math.floor(y / T)];
  const wrap = (n, length) => ((n % length) + length) % length;
  const onGround = bomb => !bomb.air;
  const overlaps = (p, c, r) => Math.abs(p.x - (c + .5) * T) < T / 2 + BODY && Math.abs(p.y - (r + .5) * T) < T / 2 + BODY;

  function bombAt(game, c, r, except) {
    return game.bombs.find(b => b !== except && onGround(b) && b.c === c && b.r === r);
  }

  function reserved(game, c, r, except) {
    return game.bombs.some(b => b !== except && b.slide?.c === c && b.slide.r === r);
  }

  function bombCell(b) {
    return b.slide?.f >= .5 ? [b.slide.c, b.slide.r] : [b.c, b.r];
  }

  function bombInTile(game, c, r, except) {
    return game.bombs.find(b => {
      if (b === except || !onGround(b)) return false;
      const [bc, br] = bombCell(b);
      return bc === c && br === r;
    });
  }

  function liveFlameAt(game, c, r) {
    return game.fire.some(f => game.time - f.born < ACTIVE && f.tiles.some(z => z.c === c && z.r === r));
  }

  function spawnCell(game, [startC, startR]) {
    let best = null, distance = Infinity;
    for (let r = 1; r < game.map.length - 1; r++) {
      for (let c = 1; c < game.map[r].length - 1; c++) {
        const d = Math.abs(c - startC) + Math.abs(r - startR);
        if (d >= distance || game.map[r][c] !== 0) continue;
        if (bombAt(game, c, r) || reserved(game, c, r) || liveFlameAt(game, c, r)) continue;
        if (game.players.some(p => p.life && overlaps(p, c, r))) continue;
        best = [c, r];
        distance = d;
      }
    }
    return best;
  }

  function makePlayer(id, color, cell) {
    const [c, r] = cell;
    return {
      id, color, corner: id, x: (c + .5) * T, y: (r + .5) * T, dir: 'down', life: 3,
      stun: 0, stunStartedAt: 0, safe: 0, moving: false, walking: false, walk: 0,
      ...STARTING_STATS, notice: null, action: null,
    };
  }

  function roundSeat(game, id, color = 'white', reservedCorners = []) {
    const details = levelRules.get(game);
    const occupied = new Set(reservedCorners);
    for (const player of game.players) {
      if (player.id !== id) occupied.add(player.corner);
    }
    const order = details.corners ?? SLOTS;
    const preferred = order[id - 1];
    const corner = preferred <= 4 && !occupied.has(preferred) ? preferred : order.find(value => !occupied.has(value));
    return { id, corner, color: details.colors?.[id - 1] ?? color };
  }

  function resetPositions(game) {
    const details = levelRules.get(game);
    // Reuse identities on an in-place reset and fill the four corners first.
    const players = game.players;
    game.players = [];
    for (const p of players) {
      const seat = roundSeat(game, p.id, p.color);
      Object.assign(p, makePlayer(p.id, seat.color, SPAWNS[seat.corner - 1]), seat, {
        team: null, soloColor: details.colors?.[p.id - 1] ?? p.soloColor ?? p.color,
      });
      game.players.push(p);
    }
  }

  function syncTeams(game) {
    if (game.phase !== 'countdown') return;
    const details = levelRules.get(game);
    const count = game.players.length;
    const pairCount = count === 4 || count === 6 ? count / 2 : 0;
    if (details.pairCount === pairCount) return;
    details.pairCount = pairCount;
    game.teamMode = pairCount > 0;
    if (game.teamMode) {
      const random = details.random ?? Math.random;
      const paired = shuffle(game.players.slice(), random);
      const colors = shuffle(COLORS.slice(), random);
      paired.forEach((player, i) => {
        player.team = Math.floor(i / 2) + 1;
        player.color = colors[player.team - 1];
      });
    } else {
      for (const player of game.players) Object.assign(player, { team: null, color: player.soloColor });
    }
  }

  function resetArena(game) {
    const { rules, random } = levelRules.get(game);
    const { players, time, nextEventId, nextBombId, connectedCount } = game;
    const fresh = createGame(rules, random);
    Object.assign(game, fresh, { players, time, nextEventId, nextBombId, connectedCount, hurryAt: time + HURRY_AFTER });
    levelRules.set(game, levelRules.get(fresh));
    resetPositions(game);
  }

  function beginCountdown(game) {
    // Practice bombs, damage, items and destroyed bushes never carry into battle.
    resetArena(game);
    Object.assign(game, { mode: 'versus', phase: 'countdown', startsAt: game.time + COUNTDOWN });
  }

  function setConnectedCount(game, count) {
    game.connectedCount = Math.min(game.players.length, Math.max(0, count));
    if (game.mode === 'practice' && game.connectedCount >= 2) beginCountdown(game);
    else if (game.phase === 'countdown' && game.connectedCount < 2) {
      resetArena(game);
    }
    syncTeams(game);
  }

  function addPlayer(game, id, color) {
    if (!SLOTS.includes(id)) return null;
    if (game.players.some(p => p.id === id) || game.phase === 'playing' || (game.result && game.mode === 'versus')) return null;
    const startsBattle = game.mode === 'practice' && game.connectedCount >= 1;
    const seat = roundSeat(game, id, color);
    const corner = SPAWNS[seat.corner - 1];
    const cell = startsBattle || game.phase === 'countdown' ? corner : spawnCell(game, corner);
    if (!cell) return null;
    const player = Object.assign(makePlayer(id, seat.color, cell), seat, { team: null, soloColor: seat.color });
    game.players.push(player);
    if (game.phase === 'countdown') game.startsAt = game.time + COUNTDOWN;
    setConnectedCount(game, game.connectedCount + 1);
    return player;
  }

  function checkVersus(game) {
    if (game.phase !== 'playing') return;
    const alive = game.players.filter(p => p.life > 0);
    const sides = new Set(alive.map(p => game.teamMode ? p.team : p.id));
    if (sides.size > 1) {
      // Several protected players can survive until the entire arena closes.
      if (!game.rush || !alive.every(p => p.kidsMode) || game.map.some(row => row.includes(0))) return;
      game.result = 'draw';
      game.phase = 'finished';
      return;
    }
    game.winner = alive[0]?.id ?? null;
    game.winnerTeam = game.teamMode ? alive[0]?.team ?? null : null;
    game.winnerColor = game.teamMode ? alive[0]?.color ?? null : null;
    game.result = alive.length ? 'winner' : 'draw';
    game.phase = 'finished';
  }

  function removePlayers(game, ids) {
    const departed = new Set(ids);
    if (game.phase === 'playing') {
      const { finishes } = levelRules.get(game);
      for (const player of game.players) if (departed.has(player.id) && !finishes.has(player.id)) {
        finishes.set(player.id, { at: game.time + (player.life ? .001 : 0), forfeited: Boolean(player.life) });
      }
    }
    game.players = game.players.filter(p => !departed.has(p.id));
    for (const b of game.bombs) {
      b.passIds = b.passIds.filter(slot => !departed.has(slot));
      if (departed.has(b.owner)) {
        b.owner = null;
        b.liftable = false;
      }
    }
    if (game.phase === 'countdown' && game.players.length <= 4 && game.players.some(p => p.corner > 4)) {
      resetPositions(game);
    }
    setConnectedCount(game, game.connectedCount);
    checkVersus(game);
  }

  function roundFinish(game, id) {
    return levelRules.get(game).finishes.get(id) ?? {
      at: game.players.find(player => player.id === id)?.life ? Infinity : game.time,
      forfeited: false,
    };
  }

  function removePlayer(game, id) {
    removePlayers(game, [id]);
  }

  function canAct(game, p) {
    return p && p.life > 0 && !game.result && game.phase !== 'countdown' && p.stun <= game.time;
  }

  function stunPlayer(game, player, duration) {
    const until = game.time + duration;
    if (until <= player.stun) return;
    player.stunStartedAt = game.time;
    player.stun = until;
    player.action = null;
    player.moving = false;
    player.walking = false;
    player.walk = 0;
  }

  function grantMoveGrace(b) {
    if (b.moveGrace) return;
    b.moveGrace = true;
    b.end += MOVE_FUSE_GRACE;
  }

  function passIdsAt(game, c, r) {
    return game.players.filter(p => p.life && overlaps(p, c, r)).map(p => p.id);
  }

  function drop(game, p) {
    if (game.bombs.filter(b => b.owner === p.id).length >= p.capacity) return;
    const [c, r] = tile(p.x, p.y);
    if (game.map[r]?.[c] !== 0 || bombAt(game, c, r) || reserved(game, c, r)) return;
    game.bombs.push({
      id: game.nextBombId++, owner: p.id, c, r, born: game.time, end: game.time + FUSE,
      passIds: passIdsAt(game, c, r), liftable: true, range: p.range,
    });
    cue(game, 'plant', p.id);
  }

  function throwCandidate(game, p) {
    if (!canAct(game, p) || !p.glove) return null;
    const b = bombAt(game, ...tile(p.x, p.y));
    return b?.owner === p.id && b.liftable && !b.slide && b.end > game.time ? b : null;
  }

  function startAir(game, p, b, c, r, distance, kind) {
    const [dx, dy] = DIR[p.dir];
    b.slide = null;
    delete b.stoppedAt;
    b.passIds = [];
    b.liftable = false;
    b.c = c;
    b.r = r;
    b.air = { c, r, toC: c + dx * distance, toR: r + dy * distance, dx, dy, age: 0, duration: AIR_ARC_TIME, height: 19, laps: 0, kind };
    p.action = { kind, dir: p.dir, born: game.time };
    p.notice = { text: kind === 'punch' ? 'Bomb punched' : 'Bomb thrown', until: game.time + .64 };
    cue(game, kind, p.id);
  }

  function act(game, id, action, facing) {
    const p = game.players.find(player => player.id === id);
    if (!canAct(game, p)) return;
    if (Object.hasOwn(DIR, facing) && p.dir !== facing) {
      p.dir = facing;
      p.action = null;
    }
    const [c, r] = tile(p.x, p.y);
    if (action === 'bomb') {
      const b = throwCandidate(game, p);
      if (b) {
        startAir(game, p, b, c, r, 6, 'throw');
        return b;
      }
      drop(game, p);
    }
    if (action === 'punch' && p.punch) {
      const [dx, dy] = DIR[p.dir];
      const b = bombInTile(game, c + dx, r + dy);
      if (!b) return;
      grantMoveGrace(b);
      startAir(game, p, b, ...bombCell(b), 3, 'punch');
      return b;
    }
  }

  function slideTarget(game, b, dx, dy, from = b) {
    const c = from.c + dx, r = from.r + dy;
    if (game.map[r]?.[c] !== 0 || bombAt(game, c, r, b) || reserved(game, c, r, b)) return null;
    if (game.players.some(p => p.life && overlaps(p, c, r))) return null;
    return { c, r, dx, dy, f: 0 };
  }

  function predictRoll(game, bomb, slide, distance) {
    const view = { ...bomb, slide: slide ? { ...slide } : null };
    if (!slide || distance <= 0) return view;
    const fuse = bomb.end + (!bomb.slide && !bomb.moveGrace ? MOVE_FUSE_GRACE : 0);
    let progress = slide.f + distance;
    let arrival = game.time + (1 - slide.f) / SLIDE_RATE;
    while (view.slide && progress >= 1 - 1e-8) {
      // Finish the committed segment. Check further cells from the displayed
      // position, excluding the original bomb from snapshot occupancy.
      const { c, r, dx, dy } = view.slide;
      view.c = c;
      view.r = r;
      view.slide = arrival + 1e-8 < fuse ? slideTarget(game, bomb, dx, dy, view) : null;
      if (!view.slide && fuse <= arrival + KICK_STOP_SECONDS + 1e-8) view.stoppedAt = arrival;
      arrival += 1 / SLIDE_RATE;
      progress = Math.max(0, progress - 1);
    }
    if (view.slide) view.slide.f = progress;
    return view;
  }

  function crushPickup(game, c, r) {
    const index = game.loot.findIndex(item => item.c === c && item.r === r && item.visibleAt <= game.time);
    if (index !== -1) game.loot.splice(index, 1);
  }

  function settleRoll(game, b) {
    b.slide = null;
    if (b.end > game.time + KICK_STOP_SECONDS + 1e-8) return;
    b.stoppedAt = game.time;
    b.end = Math.max(b.end, game.time + KICK_STOP_SECONDS);
  }

  function stepBombs(game, dt) {
    for (const b of game.bombs) {
      let rest = dt * SLIDE_RATE;
      while (b.slide && rest > 0) {
        const f = Math.min(rest, 1 - b.slide.f);
        b.slide.f += f;
        rest -= f;
        if (game.loot.length) crushPickup(game, ...bombCell(b));
        if (b.slide.f < 1 - 1e-8) break;
        const { c, r, dx, dy } = b.slide;
        b.c = c;
        b.r = r;
        const arrival = game.time - rest / SLIDE_RATE;
        b.slide = arrival + 1e-8 < b.end ? slideTarget(game, b, dx, dy) : null;
        if (!b.slide) settleRoll(game, b);
      }
    }
  }

  function legalLanding(game, b, c, r) {
    return game.map[r]?.[c] === 0 && !bombInTile(game, c, r, b) && !reserved(game, c, r, b);
  }

  function land(game, b, c, r) {
    b.c = c;
    b.r = r;
    b.air = null;
    b.passIds = passIdsAt(game, c, r);
    for (const player of game.players) {
      const [col, row] = tile(player.x, player.y);
      if (player.life > 0 && col === c && row === r) {
        stunPlayer(game, player, HEAD_STUN);
        cue(game, 'head', player.id);
      }
    }
    crushPickup(game, c, r);
  }

  function nearestLanding(game, b, c, r) {
    let nearest = null, distance = Infinity;
    for (let rr = 1; rr < game.map.length - 1; rr++) {
      for (let cc = 1; cc < game.map[rr].length - 1; cc++) {
        const d = Math.abs(cc - c) + Math.abs(rr - r);
        if (d < distance && legalLanding(game, b, cc, rr)) {
          distance = d;
          nearest = [cc, rr];
        }
      }
    }
    return nearest;
  }

  function needsPunchFallback(air, rows, cols) {
    return air.kind === 'punch' && air.laps >= Math.max(rows, cols);
  }

  function nextHop(a, c, r) {
    return { ...a, c, r, toC: c + a.dx, toR: r + a.dy, age: 0, duration: HOP_TIME, height: 10, laps: a.laps + 1 };
  }

  // Display an already airborne bomb between snapshots. Only solid terrain
  // predicts a bounce. Landings, player impacts, fuse changes and explosions
  // are resolved by stepAir/tick on the server.
  function predictAir(map, air, age) {
    const rows = map.length, cols = map[0].length;
    for (let hops = 0; age > air.duration && hops < 2 && !needsPunchFallback(air, rows, cols); hops++) {
      const c = wrap(air.toC, cols), r = wrap(air.toR, rows);
      const terrain = map[r][c];
      if (terrain !== 1 && terrain !== 2) break;
      age -= air.duration;
      air = nextHop(air, c, r);
    }
    return { ...air, age: Math.min(age, air.duration) };
  }

  function stepAir(game, dt) {
    const rows = game.map.length, cols = game.map[0].length;
    for (const b of game.bombs) {
      let rest = dt;
      while (b.air && rest > 0) {
        const a = b.air, elapsed = Math.min(rest, a.duration - a.age);
        a.age += elapsed;
        rest -= elapsed;
        if (a.age < a.duration - 1e-8) break;
        const c = wrap(a.toC, cols), r = wrap(a.toR, rows);
        if (legalLanding(game, b, c, r)) { land(game, b, c, r); break; }
        if (needsPunchFallback(a, rows, cols)) {
          const nearest = nearestLanding(game, b, c, r);
          if (nearest) { land(game, b, ...nearest); break; }
        }
        const terrain = game.map[r][c];
        if (a.kind === 'throw' && (terrain === 1 || terrain === 2 || terrain === BUSH_BURNING)) {
          // Cover the hop and refund part of the initial arc, up to one arc per throw.
          const refunded = a.fuseRefund ?? 0;
          a.fuseRefund = Math.min(AIR_ARC_TIME, refunded + THROW_HOP_REFUND);
          b.end += HOP_TIME + (a.fuseRefund - refunded);
        }
        b.air = nextHop(a, c, r);
      }
    }
  }

  function canEnter(game, p, x, y) {
    const radius = BODY - .025; // A body touching a tile edge can move parallel to it.
    for (const dx of [-radius, radius]) for (const dy of [-radius, radius]) {
      const [c, r] = tile(x + dx, y + dy);
      if (game.map[r]?.[c] !== 0 || reserved(game, c, r)) return false;
      const bomb = bombAt(game, c, r);
      if (bomb) {
        if (!bomb.passIds.includes(p.id) || !overlaps(p, c, r)) return false;
        // Leave a newly planted bomb freely. Once a booted player's center is
        // outside its tile, walking back into that face makes kick contact.
        if (p.kick && ((p.x < c * T && x > p.x) || (p.x >= (c + 1) * T && x < p.x) ||
            (p.y < r * T && y > p.y) || (p.y >= (r + 1) * T && y < p.y))) return false;
      }
    }
    return true;
  }

  function kickTarget(game, p, dx, dy, step) {
    if (!p.kick) return null;
    const [pc, pr] = tile(p.x, p.y);
    const reach = BODY - .025 + step;
    const [c, r] = tile(p.x + dx * reach, p.y + dy * reach);
    if (c !== pc + dx || r !== pr + dy) return null;
    const b = bombAt(game, c, r);
    if (!b || b.slide || b.stoppedAt != null) return null;
    const target = slideTarget(game, b, dx, dy);
    return target && { bomb: b, slide: target };
  }

  function movementSpeed(game, player) {
    const maxLevel = ITEM[3].max;
    const limit = game.speedLimit ?? (game.mode === 'practice' && player.touchAssist
      ? TOUCH_ROUND_SPEED_LIMIT : maxLevel);
    // Everyone collects the same levels. A touch round spreads the old
    // level-six speed over the full upgrade curve.
    const boost = SKATE_BOOST * (limit - 1) / (maxLevel - 1);
    return SPEED + (player.speed - 1) * boost;
  }

  function predictKick(game, p, dir) {
    if (!p?.kick || !canAct(game, p) || !Object.hasOwn(DIR, dir)) return null;
    const [dx, dy] = DIR[dir], step = movementSpeed(game, p) / 60;
    if (canEnter(game, p, p.x + dx * step, p.y + dy * step)) return null;
    return kickTarget(game, p, dx, dy, step);
  }

  function kickAhead(game, p, dx, dy, step, authoritative) {
    const target = kickTarget(game, p, dx, dy, step);
    if (!target) return false;
    if (authoritative) {
      const b = target.bomb;
      b.slide = target.slide;
      b.liftable = false;
      // A kicker who just stepped off this bomb can still be touching it.
      // Keep their way out open while the bomb vacates its source tile.
      b.passIds = b.passIds.filter(id => id === p.id);
      grantMoveGrace(b);
      p.notice = { text: 'Bomb kicked', until: game.time + .75 };
      cue(game, 'kick', p.id, b.id);
    }
    return true;
  }

  function assist(game, p, dx, dy, step) {
    const orth = dx ? p.y : p.x, i = Math.floor(orth / T), lead = BODY + 1.5;
    // Give interior permanent blocks more room for rounding than other obstacles.
    const reach = BODY - .025 + step;
    const [c, r] = tile(p.x + dx * reach, p.y + dy * reach);
    const interiorBlock = c > 1 && c < game.map[0].length - 2 &&
      r > 0 && r < game.map.length - 1 && game.map[r][c] === 1;
    const interiorLimit = p.touchAssist ? TOUCH_INTERIOR_CORNER : INTERIOR_CORNER;
    const limit = interiorBlock ? interiorLimit : CORNER;
    const lanes = [i, i - 1, i + 1].map(n => (n + .5) * T).sort((a, b) => Math.abs(a - orth) - Math.abs(b - orth));
    for (const lane of lanes) {
      const shift = lane - orth;
      if (Math.abs(shift) < .001 || Math.abs(shift) > limit) continue;
      const ahead = dx ? canEnter(game, p, p.x + dx * lead, lane) : canEnter(game, p, lane, p.y + dy * lead);
      if (!ahead) continue;
      const offset = Math.sign(shift) * Math.min(Math.abs(shift), step * 1.35);
      const x = p.x + (dy ? offset : 0), y = p.y + (dx ? offset : 0);
      if (canEnter(game, p, x, y)) { p.x = x; p.y = y; p.moving = true; return; }
    }
  }

  function move(game, p, dir, dt, authoritative) {
    p.moving = false;
    p.walking = Boolean(canAct(game, p) && Object.hasOwn(DIR, dir));
    if (!p.walking) { p.walk = 0; return; }
    if (p.action && p.dir !== dir) p.action = null;
    p.dir = dir;
    const [dx, dy] = DIR[dir], step = movementSpeed(game, p) * dt;
    const x = p.x + dx * step, y = p.y + dy * step;
    if (canEnter(game, p, x, y)) { p.x = x; p.y = y; p.moving = true; }
    else if (!kickAhead(game, p, dx, dy, step, authoritative)) assist(game, p, dx, dy, step);
    p.walk += dt;
  }

  function predictMove(game, player, dir, dt) {
    // Small replay steps keep a delayed frame from tunneling through a wall.
    for (let remaining = dt; remaining > 1e-8; remaining -= 1 / 60) {
      move(game, player, dir, Math.min(1 / 60, remaining), false);
    }
    return player;
  }

  function mergeFlame(a, b) {
    if (!a || b.kind === 'center') return b;
    if (a.kind === 'center') return a;
    const horizontal = piece => Math.abs(Math.cos(piece.angle)) > .5;
    if (horizontal(a) !== horizontal(b)) return { ...a, kind: 'center', angle: 0 };
    if (a.kind === 'bar') return a;
    if (b.kind === 'bar') return b;
    return Math.cos(a.angle - b.angle) < 0 ? { ...a, kind: 'bar' } : a;
  }

  function exposedPickups(game, cols) {
    const cover = new Map();
    for (const item of game.loot) {
      if (item.visibleAt <= game.time) cover.set(item.r * cols + item.c, false);
    }
    return cover;
  }

  function burnPickup(game, cover, c, r, cols) {
    const cell = r * cols + c;
    if (!cover.has(cell)) return false;
    if (!cover.get(cell)) {
      cover.set(cell, true);
      game.itemBurns.push({ c, r, born: game.time });
    }
    return true;
  }

  function explode(game, rules, b, cover, cols, wave) {
    if (!game.bombs.includes(b)) return;
    const [col, row] = bombCell(b);
    game.bombs.splice(game.bombs.indexOf(b), 1);
    const first = !wave;
    wave ??= { born: game.time, byCell: new Map(), origins: [] };
    wave.origins.push({ c: col, r: row });
    burnPickup(game, cover, col, row, cols);
    const burst = [{ c: col, r: row, kind: 'center', angle: 0 }], chain = [];
    for (const [dx, dy] of Object.values(DIR)) {
      const arm = [];
      for (let i = 1; i <= b.range; i++) {
        const c = col + i * dx, r = row + i * dy, value = game.map[r]?.[c] ?? 1;
        if (value === 1 || value === BUSH_BURNING) break;
        arm.push({ c, r, kind: 'bar', angle: Math.atan2(dy, dx) });
        if (value === 2) {
          // The burning bush still provides cover against other rays in this chain.
          game.map[r][c] = BUSH_BURNING;
          game.debris.push({ c, r, born: wave.born, opensAt: wave.born + BUSH_CLEAR });
          const item = (levelRules.get(game).itemMap ?? rules.itemMap)[r][c];
          if (ITEM[item]) game.loot.push({ c, r, item, visibleAt: wave.born + FLAME });
          break;
        }
        const pickup = burnPickup(game, cover, c, r, cols);
        const next = bombInTile(game, c, r);
        if (next) chain.push(next);
        if (pickup || next) break;
      }
      if (arm.length) arm[arm.length - 1].kind = 'end';
      burst.push(...arm);
    }
    for (const z of burst) {
      const key = z.r * cols + z.c;
      wave.byCell.set(key, mergeFlame(wave.byCell.get(key), z));
    }
    for (const next of chain) explode(game, rules, next, cover, cols, wave);
    if (first) {
      const id = cue(game, 'blast');
      game.fire.push({ id, born: wave.born, tiles: [...wave.byCell.values()], origins: wave.origins });
    }
  }

  function scatterLoot(game, player) {
    const earned = [];
    for (const [item, { key }] of Object.entries(ITEM)) {
      const count = player[key] - STARTING_STATS[key];
      for (let i = 0; i < count; i++) earned.push(Number(item));
    }
    if (!earned.length) return;

    const random = levelRules.get(game).random ?? Math.random;
    const [fromC, fromR] = tile(player.x, player.y);
    const nearby = [], adjacent = [];
    for (let r = fromR - 3; r <= fromR + 3; r++) for (let c = fromC - 3; c <= fromC + 3; c++) {
      const distance = Math.abs(c - fromC) + Math.abs(r - fromR);
      if (!distance || distance > 3 || game.map[r]?.[c] !== 0) continue;
      if (bombAt(game, c, r) || reserved(game, c, r) || game.loot.some(item => item.c === c && item.r === r)) continue;
      if (game.rush?.falling.some(rock => rock.c === c && rock.r === r && rock.at <= game.time + .85)) continue;
      (distance === 1 ? adjacent : nearby).push({ c, r });
    }
    const destinations = [...shuffle(nearby, random), ...shuffle(adjacent, random)];
    shuffle(earned, random);
    const dropCount = Math.min(6, earned.length, destinations.length);
    for (let i = 0; i < dropCount; i++) {
      const startAt = game.time + .15 + i * .024;
      game.loot.push({
        ...destinations[i], item: earned[i], visibleAt: startAt + .55,
        scatter: { c: fromC, r: fromR, startAt },
      });
    }
    if (dropCount) cue(game, 'scatter', player.id);
  }

  function knockOut(game, player, cause) {
    player.life = 0;
    player.knockout = cause;
    if (game.phase === 'playing') levelRules.get(game).finishes.set(player.id, { at: game.time, forfeited: false });
    // A fatal hit takes priority over an existing stun or grace period.
    player.stun = 0;
    stunPlayer(game, player, KO_FRAMES * KO_FRAME_SECONDS);
    scatterLoot(game, player);
    cue(game, 'ko', player.id);
  }

  function resolvePlayer(game, p) {
    if (!p.life) return;
    const [c, r] = tile(p.x, p.y);
    if (game.time >= p.safe && liveFlameAt(game, c, r)) {
      if (p.life === 1 && !p.kidsMode) knockOut(game, p, 'blast');
      else {
        if (!p.kidsMode) {
          p.life--;
          cue(game, 'hurt', p.id);
        }
        stunPlayer(game, p, BLAST_STUN);
        p.safe = p.stun + .83;
      }
    }
    if (!p.life || p.stun > game.time) return;
    const idx = game.loot.findIndex(item => item.c === c && item.r === r && item.visibleAt <= game.time);
    if (idx < 0) return;
    const pickup = game.loot.splice(idx, 1)[0];
    let text;
    const caps = roundCaps(game);
    if (pickup.maxPower) {
      for (const { key, max } of Object.values(ITEM)) p[key] = caps[key] ?? max;
      text = 'MAX power';
    } else {
      const { key, max, name } = ITEM[pickup.item];
      const cap = caps[key] ?? max;
      text = p[key] >= cap ? 'Upgrade maxed' : name;
      p[key] = Math.min(cap, p[key] + 1);
    }
    p.notice = { text, until: game.time + 1.6 };
    cue(game, 'pickup', p.id);
  }

  function dropRock(game, { c, r }) {
    const crushedBush = game.map[r][c] === 2;
    game.map[r][c] = 1;
    const outside = item => item.c !== c || item.r !== r;
    game.loot = game.loot.filter(outside);
    game.debris = game.debris.filter(outside);
    game.itemBurns = game.itemBurns.filter(outside);
    game.bombs = game.bombs.filter(bomb => {
      if (bomb.air) return true;
      const [bc, br] = bombCell(bomb);
      if (bc === c && br === r) return false;
      if (bomb.slide && (!outside(bomb) || !outside(bomb.slide))) {
        // Settle a rolling bomb on the side it occupied when the rock landed.
        Object.assign(bomb, { c: bc, r: br, passIds: passIdsAt(game, bc, br) });
        settleRoll(game, bomb);
      }
      return true;
    });
    cue(game, 'rock');
    for (const p of game.players) {
      if (!p.life) continue;
      const [pc, pr] = tile(p.x, p.y);
      if (pc !== c || pr !== r) continue;
      if (!p.kidsMode) knockOut(game, p, 'rock');
      else {
        const destination = nearestLanding(game, null, c, r);
        if (destination) {
          p.x = (destination[0] + .5) * T;
          p.y = (destination[1] + .5) * T;
          p.stun = 0;
          p.safe = game.time + .83;
        }
      }
    }
    return crushedBush;
  }

  function tossMaxPickups(game, details, alive) {
    const positions = alive.map(p => tile(p.x, p.y));
    const key = (c, r) => r * game.map[0].length + c;
    const earlyRocks = new Set(details.rockRoute.slice(0, 1 + Math.floor(HURRY_WARNING / ROCK_INTERVAL))
      .map(({ c, r }) => key(c, r)));
    const occupied = new Set(game.loot.map(({ c, r }) => key(c, r)));
    const candidates = [];
    for (let r = 1; r < game.map.length - 1; r++) for (let c = 1; c < game.map[r].length - 1; c++) {
      if (game.map[r][c] !== 0 || earlyRocks.has(key(c, r)) || occupied.has(key(c, r)) ||
          bombAt(game, c, r) || reserved(game, c, r) || liveFlameAt(game, c, r) ||
          positions.some(([x, y]) => Math.abs(x - c) + Math.abs(y - r) < 2)) continue;
      candidates.push({ c, r });
    }
    const random = details.random ?? Math.random;
    shuffle(candidates, random).slice(0, alive.length).forEach(({ c, r }, i) => {
      const startAt = game.time + i * .045;
      // Keep the bomb-up sprite ID so tabs open before the update can still draw the pickup.
      game.loot.push({ c, r, item: 2, maxPower: true, visibleAt: startAt + .55,
        scatter: { c: Math.max(0, Math.min(game.map[r].length - 1, c + (random() < .5 ? -3 : 3))), r: r - 2, startAt } });
    });
  }

  function advanceRush(game, details) {
    if (game.time + 1e-9 < game.hurryAt || !game.players.some(p => p.life)) return;
    const previous = game.rush;
    if (!previous) tossMaxPickups(game, details, game.players.filter(p => p.life));
    const falling = previous?.falling.slice() || [];
    const firstImpact = game.hurryAt + HURRY_WARNING;
    const route = details.rockRoute;
    while (details.nextRock < route.length) {
      const at = firstImpact + details.nextRock * ROCK_INTERVAL;
      if (game.time + 1e-9 < at - ROCK_SHADOW_SECONDS) break;
      falling.push({ ...route[details.nextRock++], at });
    }
    const impacts = falling.filter(rock => rock.at <= game.time + 1e-9);
    let crushedBush = false;
    for (const rock of impacts) {
      if (dropRock(game, rock)) crushedBush = true;
    }
    if (!previous || impacts.length || falling.length !== previous.falling.length) {
      game.rush = {
        falling: falling.slice(impacts.length),
        impacts: impacts.length ? impacts : previous?.impacts || [],
      };
    }
    return crushedBush;
  }

  function tick(game, rules, dt, directions = {}) {
    if (game.result || !game.players.length) return;
    game.time += dt;
    if (game.phase === 'countdown') {
      if (game.time >= game.startsAt - 1e-9) {
        game.speedLimit = !game.beginnerCaps && game.players.some(player => player.touchAssist)
          ? TOUCH_ROUND_SPEED_LIMIT : ITEM[3].max;
        game.phase = 'playing';
        game.startsAt = null;
        game.hurryAt = game.time + HURRY_AFTER;
      }
      return;
    }
    game.events = game.events.filter(e => game.time - e.time < .75);
    game.debris = game.debris.filter(z => {
      if (game.time < z.opensAt) return true;
      if (game.map[z.r][z.c] === BUSH_BURNING) game.map[z.r][z.c] = 0;
      return false;
    });
    const details = levelRules.get(game);
    const rockClearedBush = advanceRush(game, details);
    stepBombs(game, dt);
    stepAir(game, dt);
    for (const p of game.players) move(game, p, directions[p.id], dt, true);
    const cols = game.map[0].length;
    let cover;
    for (const b of [...game.bombs]) {
      b.passIds = b.passIds.filter(id => game.players.some(p => p.id === id && p.life && overlaps(p, b.c, b.r)));
      if (b.liftable) {
        const owner = game.players.find(p => p.id === b.owner);
        b.liftable = Boolean(owner && Math.floor(owner.x / T) === b.c && Math.floor(owner.y / T) === b.r);
      }
      if (onGround(b) && ((!b.slide && game.time + 1e-8 >= b.end) || liveFlameAt(game, ...bombCell(b)))) {
        // All explosions in the same step share the pickup shields.
        cover ??= exposedPickups(game, cols);
        explode(game, rules, b, cover, cols);
      }
    }
    if (cover?.size) game.loot = game.loot.filter(item => item.visibleAt > game.time || !cover.get(item.r * cols + item.c));
    game.fire = game.fire.filter(f => game.time - f.born < FLAME);
    game.itemBurns = game.itemBurns.filter(z => game.time - z.born < rules.itemBurn.length * .06);
    for (const p of game.players) resolvePlayer(game, p);
    if (game.mode === 'versus') { checkVersus(game); return; }
    // A disconnected slot can remain reserved while the connected player practices.
    const p = game.players.find(player => Object.hasOwn(directions, player.id)) || game.players[0];
    if (!p.life && game.time >= p.stun) game.result = 'lost';
    if (p.life && (rockClearedBush || (game.time >= p.stun && !game.fire.length)) &&
        !game.map.some(row => row.includes(2))) game.result = 'win';
    if (game.result) game.phase = 'finished';
  }

  return {
    TILE_SIZE: T, SLIDE_TILES_PER_SECOND: SLIDE_RATE, FLAME_SECONDS: FLAME, FLAME_ACTIVE_SECONDS: ACTIVE, FIRE_REPLAY_SECONDS: 1,
    ROCK_SHADOW_SECONDS, HURRY_AFTER, HURRY_WARNING, KO_FRAMES, KO_FRAME_SECONDS, SLOTS,
    createGame, roundSeat, roundFinish, roundCaps, addPlayer, removePlayer, removePlayers, setConnectedCount, canAct, act, tick, predictMove, predictAir, predictKick, predictRoll, canEnter, throwCandidate, mergeFlame,
  };
});
