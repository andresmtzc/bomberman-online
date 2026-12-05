'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const vm = require('node:vm');
const WebSocket = require('ws');
const { makeServer } = require('../server');
const BomberSim = require('../game/simulation');
const ArenaWire = require('../public/wire');

const source = readFileSync(path.join(__dirname, '../public/network.js'), 'utf8');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, timeout = 3000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = check();
    if (value) return value;
    await delay(5);
  }
  assert.fail('Timed out waiting for ' + check.toString());
}

function makeClient(base, entries = new Map(), options = {}, profileStorage = new Map()) {
  const location = new URL(base);
  const context = {
    window: { ArenaWire }, location, crypto: globalThis.crypto, console, WebSocket,
    history: { replaceState(_state, _title, url) { location.href = url; } },
    sessionStorage: { getItem: key => entries.get(key), setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key) },
    localStorage: { getItem: key => profileStorage.get(key), setItem: (key, value) => profileStorage.set(key, value) },
    structuredClone, performance, URL, setInterval, clearInterval, setTimeout, clearTimeout, BomberSim,
  };
  vm.runInNewContext(source, context);
  return new context.window.ArenaNetwork(options);
}

test('player identity and name persist in the same browser across new tabs', () => {
  const example = 'https://bm.example/';
  const storage = new Map();
  const first = makeClient(example, new Map(), {}, storage);
  first.setName(' 🎮   Ana Sol ');
  const reopened = makeClient(example, new Map(), {}, storage);
  assert.equal(reopened.profile.id, first.profile.id);
  assert.equal(reopened.profile.name, 'Ana Sol');
  assert.notEqual(makeClient(example).profile.id, first.profile.id);
});

test('a configured short domain joins and shares the existing match from its root', () => {
  const inviteOrigin = 'https://bm.example';
  const defaultGame = 'a'.repeat(32);
  const otherGame = 'b'.repeat(32);
  const options = { inviteOrigin, defaultGame };
  for (const url of [inviteOrigin + '/', inviteOrigin + '/?g=' + defaultGame,
    'https://previous.example/?g=' + defaultGame]) {
    const client = makeClient(url, new Map(), options);
    assert.equal(client.game, defaultGame);
    assert.equal(client.inviteUrl, inviteOrigin + '/');
  }
  const privateGame = makeClient(inviteOrigin + '/?g=' + otherGame, new Map(), options);
  assert.equal(privateGame.game, otherGame);
  assert.equal(privateGame.inviteUrl, inviteOrigin + '/?g=' + otherGame);
  for (const url of [inviteOrigin + '/?new=1', 'https://previous.example/']) {
    const client = makeClient(url, new Map(), options);
    assert.equal(client.game, defaultGame);
    assert.equal(client.inviteUrl, inviteOrigin + '/');
  }
});

test('hosted games fill available seats and a reset disconnects all players', async t => {
  const defaultGame = 'a'.repeat(32);
  const staleGame = 'b'.repeat(32);
  const server = makeServer({ defaultGame });
  const clients = [];
  t.after(async () => {
    for (const client of clients) client.close();
    await new Promise(resolve => server.close(resolve));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const config = await fetch(base + '/client-config.json').then(response => response.json());
  async function join(path, options = {}) {
    const client = makeClient(base + path, new Map(), { ...config, ...options });
    clients.push(client);
    client.connect();
    await until(() => client.phase === 'online');
    return client;
  }
  for (let slot = 1; slot <= 6; slot++) {
    const player = await join(slot === 2 ? '/?g=' + staleGame : '/?new=1', { touchAssist: slot === 1 });
    assert.equal(player.game, defaultGame);
    assert.equal(player.slot, slot);
  }
  const seventh = await join('/');
  assert.equal(clients[0].latest.world.players.find(p => p.id === 1).touchAssist, true);
  assert.equal(clients[0].latest.world.players.find(p => p.id === 2).touchAssist, undefined);
  assert.notEqual(seventh.game, defaultGame);
  assert.equal(seventh.slot, 1);
  assert.equal((await join('/?g=' + staleGame)).game, seventh.game);
  assert.equal((await join(new URL(seventh.inviteUrl).search)).game, seventh.game);
  assert.deepEqual(server.kickAll(), { matches: 2, players: 9 });
  await until(() => clients.every(client => client.phase === 'kicked'));
  assert.deepEqual(server.kickAll(), { matches: 0, players: 0 });
  const rejoined = await join('/');
  assert.equal(rejoined.game, defaultGame);
  assert.equal(rejoined.slot, 1);
});

test('Leave immediately frees a seat and forgets it; a disconnected seat can only be reclaimed with its token', async t => {
  const server = makeServer();
  const clients = [];
  t.after(async () => {
    for (const client of clients) client.close();
    await new Promise(resolve => server.close(resolve));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  async function join(url, storage) {
    const client = makeClient(url, storage);
    clients.push(client);
    client.connect();
    await until(() => client.phase === 'online' || client.phase === 'full');
    return client;
  }
  const host = await join(base);
  const leftStorage = new Map(), droppedStorage = new Map();
  const leaving = await join(host.inviteUrl, leftStorage);
  const dropped = await join(host.inviteUrl, droppedStorage);
  await join(host.inviteUrl);
  await join(host.inviteUrl);
  await join(host.inviteUrl);
  const staleMessage = leaving.socket.onmessage;
  leaving.leave();
  staleMessage({data:JSON.stringify({t:'joined', slot:2, token:'stale'})});
  leaving.connect();
  assert.equal(leaving.phase, 'left');
  assert.equal(leaving.socket, null);
  assert.equal(leaving.frame(), null);
  assert.equal(leftStorage.size, 0, 'an old message must not restore the token after Leave');
  await until(() => !host.frame().players.some(p => p.id === 2), 1000);
  assert.equal((await join(host.inviteUrl)).slot, 2);

  const token = dropped.token;
  dropped.close();
  await until(() => !host.latest.seats.some(peer => peer[0] === 3));
  assert.ok(host.frame().players.some(p => p.id === 3));
  assert.equal((await join(host.inviteUrl)).phase, 'full');
  const resumed = await join(host.inviteUrl, droppedStorage);
  assert.equal(resumed.slot, 3);
  assert.equal(resumed.token, token);
});

test('a localhost player can share an HTTPS invite and ping requires a matching browser echo', async t => {
  const publicOrigin = 'https://normal-zone.example';
  const server = makeServer({ publicOrigin });
  const clients = [];
  let raw;
  t.after(async () => {
    for (const client of clients) client.close();
    raw?.terminate();
    await new Promise(resolve => server.close(resolve));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const config = await fetch(base + '/client-config.json').then(response => response.json());
  assert.equal(config.inviteOrigin, publicOrigin);
  const host = makeClient(base, new Map(), config);
  clients.push(host);
  host.connect();
  await until(() => host.phase === 'online');
  assert.equal(host.inviteUrl, publicOrigin + '/?g=' + host.game);

  // A terminating proxy may answer WebSocket control frames itself. Only the
  // application payload received and echoed by the game counts toward latency.
  raw = new WebSocket(base.replace('http:', 'ws:') + '/play', { origin: publicOrigin });
  let probe;
  raw.on('message', bytes => {
    const packet = JSON.parse(bytes);
    if (packet.t === 'probe') probe = packet.nonce;
  });
  await once(raw, 'open');
  raw.send(JSON.stringify({ t: 'join', game: new URL(host.inviteUrl).searchParams.get('g') }));
  await until(() => Number.isSafeInteger(probe) && host.latest.seats.length === 2);
  const remotePing = () => host.latest.seats.find(peer => peer[0] === 2)[3];
  raw.send(JSON.stringify({ t: 'probe-ack', nonce: probe + 1 }));
  await delay(90);
  assert.equal(remotePing(), null);
  raw.send(JSON.stringify({ t: 'probe-ack', nonce: probe }));
  await until(() => remotePing() >= 80);
  assert.ok(Number.isFinite(host.ping));
});

test('four browser clients join the invite, predict local input, recover seats and resolve a battle', async t => {
  const server = makeServer({ rejoinMs: 1800 });
  const clients = [];
  t.after(async () => {
    for (const client of clients) client.close();
    await new Promise(resolve => server.close(resolve));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  function open(url, storage) {
    const client = makeClient(url, storage);
    clients.push(client);
    client.connect();
    return client;
  }

  const storage = new Map();
  const a = open(base, storage);
  await until(() => a.phase === 'online');
  assert.equal(a.slot, 1);
  assert.equal(a.wire?.VERSION, ArenaWire.VERSION);
  assert.equal(a.frame().phase, 'practice');
  const start = a.frame().players[0].x;
  a.setDirection(start < 200 ? 'right' : 'left');
  await until(() => a.frame().players[0].x !== start);
  a.setDirection(null);
  a.action('bomb');
  assert.equal(a.frame().bombs.length, 1, 'the local preview must appear before the server can ack');
  await until(() => a.latest.world.bombs.length === 1);

  // Opening a duplicate tab with the same stored token must never evict P1.
  const b = open(a.inviteUrl, new Map(storage));
  await until(() => b.phase === 'online' && a.frame().players.length === 2);
  assert.equal(b.slot, 2);
  assert.equal(a.frame().phase, 'countdown');
  assert.equal(a.frame().bombs.length, 0);
  const twoStart = a.latest.world.startsAt;

  b.socket.close();
  await until(() => a.frame().phase === 'practice');
  await until(() => b.phase === 'online' && a.frame().phase === 'countdown');
  assert.equal(b.slot, 2);
  assert.ok(a.latest.world.startsAt > twoStart);
  const map = a.latest.world.map;
  const opening = Array.from(a.latest.world.players, ({ id, soloColor, corner }) => ({ id, soloColor, corner }));

  const c = open(a.inviteUrl), d = open(a.inviteUrl);
  let info;
  a.onStatus = update => { info = update; };
  await until(() => c.phase === 'online' && d.phase === 'online' && a.frame().players.length === 4);
  await until(() => Object.keys(info?.pings || {}).length === 4 && Object.values(info.pings).every(Number.isFinite));
  const players = a.frame().players;
  assert.equal(a.frame().teamMode, true);
  assert.equal(new Set(players.map(p => p.color)).size, 2);
  assert.equal(new Set(players.map(p => p.corner)).size, 4);
  assert.deepEqual(a.latest.world.map, map, 'late countdown joins keep the map');
  assert.deepEqual(Array.from(players.slice(0, 2), ({ id, soloColor, corner }) => ({ id, soloColor, corner })), opening);
  assert.deepEqual([...players].map(p => p.id).sort(), [1, 2, 3, 4]);
  const fourStart = a.latest.world.startsAt;
  const firstColor = d.frame().players.find(p => p.id === d.slot).color;
  d.socket.close();
  await until(() => d.phase === 'reconnecting');
  await until(() => d.phase === 'online');
  assert.equal(d.frame().players.find(p => p.id === d.slot).color, firstColor);
  assert.equal(a.latest.world.startsAt, fourStart, 'a resumed seat with remaining quorum must not reset countdown');

  const isolated = open(base);
  await until(() => isolated.phase === 'online');
  assert.notEqual(isolated.inviteUrl, a.inviteUrl);
  assert.equal(isolated.frame().players.length, 1);
  assert.equal(isolated.slot, 1);

  d.close();
  await until(() => a.frame().players.length === 3);
  assert.equal(a.frame().teamMode, false);
  await until(() => a.frame().phase === 'playing', 11_000);
  c.leave();
  await until(() => a.frame().players.length === 2, 1000);
  assert.equal(a.frame().result, null);
  a.action('bomb');
  await until(() => b.frame().bombs.some(bomb => bomb.owner === 1));
  const priorRound = a.round;

  let late = open(a.inviteUrl);
  await until(() => late.phase === 'online' && a.frame().waiting.length === 1);
  assert.equal(late.slot, 3);
  const queuedColor = a.frame().waiting[0].color;
  late.setDirection('right');
  late.action('bomb');
  assert.doesNotThrow(() => late.frame());
  late.socket.send(JSON.stringify({t:'input', round:priorRound, seq:1, dir:'right', action:'bomb'}));
  await delay(80);
  assert.equal(a.frame().players.length, 2);
  assert.equal(a.frame().bombs.some(bomb => bomb.owner === 3), false);
  late.socket.close();
  await until(() => late.phase === 'reconnecting');
  await until(() => late.phase === 'online');
  assert.equal(late.slot, 3);
  assert.equal(late.frame().waiting[0].color, queuedColor);
  late.leave();
  await until(() => a.frame().waiting.length === 0, 1000);
  late = open(a.inviteUrl);
  await until(() => late.phase === 'online' && a.frame().waiting.length === 1);
  assert.equal(late.slot, 3);

  while (b.latest.world.players.find(p => p.id === 2).life) {
    const life = b.latest.world.players.find(p => p.id === 2).life;
    await until(() => b.latest.world.players.find(p => p.id === 2).stun <= b.latest.world.time);
    b.action('bomb');
    await until(() => b.latest.world.bombs.some(bomb => bomb.owner === 2));
    await until(() => b.latest.world.players.find(p => p.id === 2).life < life, 3500);
  }
  await until(() => a.frame().result === 'winner');
  const observedResult = performance.now();
  assert.equal(a.frame().winner, 1);
  const guestStorage = new Map();
  const celebrating = open(a.inviteUrl, guestStorage);
  await until(() => celebrating.phase === 'online');
  assert.equal(celebrating.slot, 4);
  assert.deepEqual(Array.from(celebrating.frame().waiting, guest => guest.id), [3, 4]);
  assert.equal(celebrating.frame().winner, 1);
  b.leave();
  await until(() => !a.frame().players.some(p => p.id === 2), 1000);
  const replacement = open(a.inviteUrl);
  await until(() => replacement.phase === 'online');
  assert.equal(replacement.slot, 2);
  assert.ok(replacement.frame().waiting.some(p => p.id === 2));
  assert.equal(replacement.frame().winner, 1, 'a defeated player leaving must not change the outcome');
  a.socket.send(JSON.stringify({t:'restart'}));
  await delay(2900);
  assert.equal(a.round, priorRound, 'the celebration must remain visible to late arrivals');
  celebrating.close();
  await until(() => a.round > priorRound);
  assert.ok(performance.now() - observedResult >= 3900);
  assert.equal(a.frame().phase, 'countdown');
  assert.ok(a.latest.world.startsAt - a.latest.world.time > 9.8);
  assert.deepEqual(Array.from(a.frame().players, p => p.id).sort(), [1, 2, 3], 'only connected seats enter the next round');
  assert.equal(new Set(a.frame().players.map(p => p.color)).size, 3);
  assert.equal(new Set(a.frame().players.map(p => p.corner)).size, 3);
  assert.equal(a.frame().waiting[0].id, 4, 'disconnected queued seat is still reserved during grace');
  const returning = open(a.inviteUrl, guestStorage);
  await until(() => returning.phase === 'online' && a.frame().players.length === 4);
  assert.equal(returning.slot, 4);
  assert.equal(a.frame().waiting.length, 0);
  assert.equal(a.frame().teamMode, true);
});

test('six invitees share three teams and the seventh sees a full game', async t => {
  const server = makeServer({ roundRandom: () => .37 });
  const clients = [];
  t.after(async () => {
    for (const client of clients) client.close();
    await new Promise(resolve => server.close(resolve));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  async function join(url) {
    const client = makeClient(url);
    clients.push(client);
    client.connect();
    await until(() => client.phase === 'online' || client.phase === 'full');
    return client;
  }
  const host = await join(base);
  for (let id = 2; id <= 6; id++) assert.equal((await join(host.inviteUrl)).slot, id);
  await until(() => clients.every(client => client.latest?.seats.length === 6 && client.frame()?.teamMode));
  const roster = client => Array.from(client.frame().players, ({ id, team, color, corner }) => ({ id, team, color, corner }));
  const players = roster(host);
  for (const client of clients) assert.deepEqual(roster(client), players);
  assert.equal(new Set(players.map(p => p.corner)).size, 6);
  assert.deepEqual(players.slice(4).map(p => p.corner).sort(), [5, 6]);
  assert.equal(new Set(players.map(p => p.color)).size, 3);
  assert.equal((await join(host.inviteUrl)).phase, 'full');
  const six = clients[5];
  six.socket.close();
  await until(() => six.phase === 'reconnecting');
  await until(() => six.phase === 'online' && host.latest.seats.length === 6);
  assert.deepEqual(roster(six), players, 'reconnecting keeps the countdown teams');
  six.leave();
  await until(() => !host.frame().teamMode && host.frame().players.length === 5);
  assert.equal(new Set(host.frame().players.map(p => p.color)).size, 5);
});
