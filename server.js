'use strict';

const http = require('node:http');
const path = require('node:path');
const { createReadStream } = require('node:fs');
const { stat } = require('node:fs/promises');
const { randomBytes, randomInt } = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');
const Sim = require('./game/simulation');
const Wire = require('./public/wire');
const rules = require('./game/rules.json');
const stageIds = Object.keys(require('./public/assets/stages.json'));
const { createProfiles, profileId } = require('./game/profiles');

const STEP = 1 / 60;
const ACTIVE_SEND_TICKS = 2;
const IDLE_SEND_TICKS = 15;
const REJOIN_MS = 15_000;
const LEAVE_CODE = 4001;
const CELEBRATION_MS = 4_000;
const KICK_CODE = 4002;
const GAME_KEY = /^[a-f0-9]{32}$/;
const MAX_MISSED_WAVES = 128;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.svg': 'image/svg+xml', '.ttf': 'font/ttf'
};
const gameFiles = new Set(['/game/simulation.js', '/game/rules.json']);
const publicRoot = path.join(__dirname, 'public');
const directions = new Set([null, 'up', 'down', 'left', 'right']);

async function serve(req, res, inviteOrigin, defaultGame) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
    if (pathname === '/client-config.json') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ inviteOrigin, defaultGame }));
      return;
    }
    if (pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
      return;
    }
    const file = gameFiles.has(pathname) ? path.join(__dirname, pathname)
      : path.resolve(publicRoot, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!gameFiles.has(pathname) && !file.startsWith(publicRoot + path.sep)) {
      res.writeHead(404).end();
      return;
    }
    const info = await stat(file);
    if (!info.isFile()) { res.writeHead(404).end(); return; }
    const etag = '"' + info.size + '-' + Math.trunc(info.mtimeMs) + '"';
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (req.headers['if-none-match'] === etag) { res.writeHead(304).end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Content-Length': info.size });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch {
    if (!res.headersSent) res.writeHead(404);
    res.end();
  }
}

function online(arena) {
  return [...arena.seats.values()].filter(seat => seat.socket?.readyState === WebSocket.OPEN);
}

function isParticipant(arena, slot) {
  return arena.world.players.some(player => player.id === slot);
}

function syncRoster(arena) {
  const connected = online(arena).filter(seat => isParticipant(arena, seat.slot));
  Sim.setConnectedCount(arena.world, connected.length);
  const reservedCorners = [];
  arena.world.waiting = [...arena.seats.values()]
    .filter(seat => !isParticipant(arena, seat.slot))
    .map(seat => {
      const player = Sim.roundSeat(arena.world, seat.slot, undefined, reservedCorners);
      reservedCorners.push(player.corner);
      return player;
    });
}

function createRoundWorld(arena, roundRandom, stageRandom) {
  if (!arena.stageBag?.length) arena.stageBag = stageIds.slice();
  const previous = arena.world?.stage;
  const available = arena.stageBag.filter(stage => stage !== previous);
  const stage = available[Math.floor(stageRandom() * available.length)];
  arena.stageBag.splice(arena.stageBag.indexOf(stage), 1);
  return Object.assign(Sim.createGame(rules, roundRandom), { stage });
}

function newRound(arena, roundRandom, stageRandom) {
  arena.round++;
  arena.world = createRoundWorld(arena, roundRandom, stageRandom);
  arena.nextRoundAt = null;
  arena.lastFireId = 0;
  arena.roundProfiles = null;
  for (const seat of arena.seats.values()) {
    seat.dir = null;
    seat.tapDir = null;
    seat.missedFire = [];
  }
  for (const seat of online(arena)) {
    Sim.addPlayer(arena.world, seat.slot);
  }
  syncRoster(arena);
  arena.baseline = null;
}

// Snapshots share one set of changes across the whole arena. A skipped delta
// (backpressure or a new connection) is always followed by a complete baseline.
function broadcast(arena) {
  const peers = online(arena);
  if (!peers.length) return;
  const world = arena.world;
  const previous = arena.baseline;
  const next = {};
  const changed = {};
  for (const [key, value] of Object.entries(world)) {
    if (key === 'players') continue;
    next[key] = JSON.stringify(value);
    if (previous?.[key] !== next[key]) changed[key] = value;
  }
  const playerPatch = [];
  next.players = {};
  for (const player of world.players) {
    const prior = previous?.players[player.id];
    const copy = {};
    const fields = { id: player.id };
    for (const [key, value] of Object.entries(player)) {
      copy[key] = value && typeof value === 'object' ? JSON.stringify(value) : value;
      if (copy[key] !== prior?.[key]) fields[key] = value;
    }
    // Optional fields can also disappear on a transition.
    for (const key of Object.keys(prior || {})) {
      if (!(key in copy)) fields[key] = null;
    }
    next.players[player.id] = copy;
    if (Object.keys(fields).length > 1) playerPatch.push(fields);
  }
  const seats = peers.map(({ slot, seq, dir, ping }) => [slot, seq, dir, ping]);
  const removed = Object.keys(previous?.players || {}).map(Number).filter(id => !next.players[id]);
  const base = { t: 'state', round: arena.round, clock: performance.now(), seats };
  const delta = { ...base, changes: changed, players: playerPatch, removed };
  // Preserve the immutable geometry just beyond the normal flame lifetime.
  // The wall-clock deadline also expires while the simulation is paused.
  const newFire = world.fire.filter(wave => wave.id > (arena.lastFireId || 0)).map(wave => ({
    wave, expiresAt: base.clock + 1000 * (Sim.FIRE_REPLAY_SECONDS - (world.time - wave.born))
  }));
  if (newFire.length) arena.lastFireId = newFire.at(-1).wave.id;
  let full, packed, json;
  for (const seat of peers) {
    if (seat.missedFire.length) seat.missedFire = seat.missedFire.filter(entry => entry.expiresAt > base.clock);
    if (seat.socket.bufferedAmount > 16_384) {
      seat.full = true;
      seat.missedFire.push(...newFire);
      if (seat.missedFire.length > MAX_MISSED_WAVES) seat.missedFire = seat.missedFire.slice(-MAX_MISSED_WAVES);
      continue;
    }
    if (!previous || seat.full) {
      const expired = seat.missedFire.map(entry => entry.wave).filter(wave => !world.fire.includes(wave));
      if (expired.length) {
        seat.socket.send(JSON.stringify({ ...base, world, missedFire: expired }));
      } else {
        full ??= JSON.stringify({ ...base, world });
        seat.socket.send(full);
      }
      seat.missedFire = [];
      seat.full = false;
    } else if (seat.wire) {
      if (!packed) {
        packed = Wire.encodeState(delta, arena.lastSeats, changed.bombs ? JSON.parse(previous.bombs) : null);
      }
      seat.socket.send(packed);
    } else {
      json ??= JSON.stringify(delta);
      seat.socket.send(json);
    }
  }
  arena.baseline = next;
  arena.lastSeats = seats;
}

function verifiedOrigin(publicOrigin) {
  if (!publicOrigin) return null;
  const url = new URL(publicOrigin);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('PUBLIC_ORIGIN must be an HTTPS origin, for example https://play.example.com');
  }
  return url.origin;
}

function hasActiveMotion(world) {
  return !world.result && (world.bombs.some(b => b.air || b.slide) || world.players.some(p => p.walking));
}

function makeServer({ rejoinMs = REJOIN_MS, publicOrigin = process.env.PUBLIC_ORIGIN,
  roundRandom = Math.random, stageRandom = Math.random, scoreFile = process.env.SCORE_FILE,
  defaultGame = process.env.DEFAULT_GAME } = {}) {
  let inviteOrigin = verifiedOrigin(publicOrigin);
  if (defaultGame && !GAME_KEY.test(defaultGame)) throw new Error('Invalid DEFAULT_GAME');
  const server = http.createServer((req, res) => serve(req, res, inviteOrigin, defaultGame));
  const profiles = createProfiles(scoreFile);
  server.setPublicOrigin = value => { inviteOrigin = verifiedOrigin(value); };
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  const arenas = new Map();
  let last = performance.now(), accumulator = 0, ticks = 0;

  server.kickAll = () => {
    const counts = { matches: arenas.size, players: 0 };
    for (const arena of arenas.values()) {
      const peers = online(arena);
      counts.players += peers.length;
      arena.seats.clear();
      for (const seat of peers) seat.socket.close(KICK_CODE, 'Game reset');
    }
    arenas.clear();
    return counts;
  };

  function selectArena(game) {
    const requested = arenas.get(game);
    if (!defaultGame || requested?.seats.size < Sim.SLOTS.length) return { arena: requested, key: game };
    const primary = arenas.get(defaultGame);
    if (primary?.seats.size < Sim.SLOTS.length) return { arena: primary, key: defaultGame };
    const available = [...arenas.values()].find(candidate => candidate.seats.size < Sim.SLOTS.length);
    return { arena: available, key: available?.key ?? (primary ? randomBytes(16).toString('hex') : defaultGame) };
  }

  function awardFinishedRound(arena) {
    if (arena.world.result && arena.roundProfiles) {
      profiles.award(arena.roundProfiles, arena.world);
      arena.roundProfiles = null;
    }
  }

  function publish(arena) {
    awardFinishedRound(arena);
    for (const player of [...arena.world.players, ...arena.world.waiting]) {
      const record = arena.seats.get(player.id)?.profile;
      if (record) Object.assign(player, { name: record.name, score: record.score });
    }
    broadcast(arena);
    arena.lastSendTick = ticks;
    arena.ackPending = false;
    arena.actionPending = false;
  }

  function publishAction(arena) {
    arena.actionPending = true;
    // Collect actions read in one I/O turn. A second successful action in
    // the same simulation tick is included in the next tick's snapshot.
    if (arena.actionQueued || arena.lastActionTick === ticks) return;
    arena.actionQueued = true;
    setImmediate(() => {
      arena.actionQueued = false;
      if (!arena.actionPending || !arena.seats.size) return;
      arena.lastActionTick = ticks;
      publish(arena);
    });
  }

  server.on('upgrade', (req, socket, head) => {
    let allowed = false;
    try {
      const origin = req.headers.origin;
      allowed = req.url === '/play' && (!origin || origin === inviteOrigin || new URL(origin).host === req.headers.host);
    } catch { /* Invalid origin. */ }
    if (!allowed) { socket.destroy(); return; }
    socket.setNoDelay(true);
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
  });

  wss.on('connection', socket => {
    let arena, seat;
    let probeAt = null;
    let probeNonce = null;
    let windowStart = performance.now(), count = 0;
    socket.on('error', () => socket.terminate());
    function ping() {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (probeAt !== null) {
        if (performance.now() - probeAt > 25_000) socket.terminate();
        return;
      }
      probeNonce = randomInt(1, 0x7fffffff);
      probeAt = performance.now();
      socket.send(JSON.stringify({ t: 'probe', nonce: probeNonce }));
    }
    const heartbeat = setInterval(ping, 2_000);
    const joinTimeout = setTimeout(() => socket.close(1008, 'Join timeout'), 5_000);

    function join(message) {
      if (message.t !== 'join' || typeof message.game !== 'string' || !GAME_KEY.test(message.game)) {
        socket.close(1008, 'Invalid game link');
        return;
      }
      // An older page cannot follow a server-assigned match or stop retrying after a kick.
      if (defaultGame && message.matchmaking !== 1) {
        socket.send(JSON.stringify({ t: 'full' }));
        socket.close(KICK_CODE, 'Reload to join');
        return;
      }
      const now = performance.now();
      // Each document has a fresh instance ID. A duplicate tab gets its own
      // seat, while a reconnect can replace a still-half-open upstream socket.
      const instance = typeof message.instance === 'string' && /^[a-f0-9]{32}$/.test(message.instance) ? message.instance : null;
      const browserId = typeof message.profileId === 'string' && profileId.test(message.profileId) ? message.profileId : null;
      const requested = arenas.get(message.game);
      const requestedSeats = requested ? [...requested.seats.values()] : [];
      seat = requestedSeats.find(entry => entry.token === message.token &&
        ((!entry.socket && entry.expires > now) || (entry.socket && instance !== null && entry.instance === instance)));
      if (!seat && browserId) {
        seat = requestedSeats.find(entry => entry.profile.id === browserId && !entry.socket && entry.expires > now);
      }
      if (seat) arena = requested;
      if (!seat) {
        const selection = selectArena(message.game);
        arena = selection.arena;
        if (!arena) {
          arena = { key: selection.key, seats: new Map(), baseline: null, round: 1, nextRoundAt: null };
          arena.world = createRoundWorld(arena, roundRandom, stageRandom);
          arenas.set(arena.key, arena);
        }
        const slot = Sim.SLOTS.find(id => !arena.seats.has(id));
        if (!slot) {
          socket.send(JSON.stringify({ t: 'full' }));
          socket.close(1000, 'Game full');
          return;
        }
        const alreadyPlaying = browserId && [...arena.seats.values()].some(entry => entry.profile.id === browserId);
        seat = {
          slot,
          token: randomBytes(24).toString('hex'),
          profile: profiles.open(alreadyPlaying ? null : browserId, message.name),
        };
        arena.seats.set(slot, seat);
      }
      clearTimeout(joinTimeout);
      const priorSocket = seat.socket;
      Object.assign(seat, { socket, instance, dir: null, tapDir: null, seq: 0, ping: null, inputAt: now, expires: Infinity, full: true, missedFire: [] });
      seat.wire = message.wire === Wire.VERSION;
      if (priorSocket) priorSocket.terminate();
      const acceptingPlayers = arena.world.mode === 'practice' || arena.world.phase === 'countdown';
      if (acceptingPlayers && !isParticipant(arena, seat.slot)) {
        if (arena.world.mode === 'practice' && (arena.world.result || online(arena).length >= 2)) newRound(arena, roundRandom, stageRandom);
        else Sim.addPlayer(arena.world, seat.slot);
      }
      syncRoster(arena);
      socket.send(JSON.stringify({ t: 'joined', game: arena.key, slot: seat.slot, token: seat.token, wire: seat.wire ? Wire.VERSION : undefined }));
      publish(arena);
      ping();
    }

    socket.on('message', (raw, binary) => {
      const now = performance.now();
      if (now - windowStart >= 1000) { count = 0; windowStart = now; }
      if (++count > 180) { socket.close(1008, 'Input rate exceeded'); return; }
      let msg;
      if (binary && !seat?.wire) { socket.close(1003); return; }
      try { msg = binary ? Wire.decodeInput(raw) : JSON.parse(raw); } catch { socket.close(1008, 'Invalid packet'); return; }
      if (!msg || typeof msg !== 'object') { socket.close(1008); return; }
      if (!seat) { join(msg); return; }
      if (seat.socket !== socket) return;
      seat.inputAt = now;
      if (msg.t === 'probe-ack' && probeAt !== null && Number.isSafeInteger(msg.nonce) && msg.nonce === probeNonce) {
        const measured = Math.max(0, now - probeAt);
        seat.ping = Math.round(seat.ping == null ? measured : .65 * seat.ping + .35 * measured);
        probeAt = probeNonce = null;
      } else if (msg.t === 'name' && typeof msg.name === 'string') {
        if (profiles.renamePlayer(seat.profile, msg.name)) publish(arena);
      } else if (msg.t === 'restart') {
        if (arena.world.mode === 'practice' && isParticipant(arena, seat.slot)) {
          newRound(arena, roundRandom, stageRandom);
          publish(arena);
        }
      } else if (msg.t === 'input' && msg.round === arena.round && Number.isSafeInteger(msg.seq) && msg.seq > seat.seq &&
                 directions.has(msg.dir) && (msg.action == null || msg.action === 'bomb' || msg.action === 'punch')) {
        seat.seq = msg.seq;
        arena.ackPending = true;
        const player = arena.world.players.find(p => p.id === seat.slot);
        if (!player || arena.world.result) return;
        if (seat.dir !== msg.dir) {
          arena.sendAfterTick = true;
          seat.dir = msg.dir;
          // A complete press/release can arrive between two 60 Hz steps.
          // Keep just the latest unconsumed press, including its facing for immediate actions.
          if (msg.dir) seat.tapDir = Sim.canAct(arena.world, player) ? msg.dir : null;
        }
        if (msg.action) {
          const eventId = arena.world.nextEventId;
          Sim.act(arena.world, seat.slot, msg.action, seat.dir || seat.tapDir);
          if (arena.world.nextEventId !== eventId) publishAction(arena);
        }
      }
    });
    socket.on('close', code => {
      clearInterval(heartbeat);
      clearTimeout(joinTimeout);
      if (seat?.socket !== socket || arena.seats.get(seat.slot) !== seat) return;
      seat.socket = null;
      seat.dir = null;
      seat.tapDir = null;
      if (code === LEAVE_CODE) {
        arena.seats.delete(seat.slot);
        Sim.removePlayers(arena.world, [seat.slot]);
        if (!arena.seats.size) {
          arenas.delete(arena.key);
          return;
        }
      } else {
        seat.expires = performance.now() + rejoinMs;
      }
      syncRoster(arena);
      publish(arena);
    });
  });

  const timer = setInterval(() => {
    const now = performance.now();
    accumulator += Math.min((now - last) / 1000, .12);
    last = now;
    while (accumulator >= STEP) {
      accumulator -= STEP;
      ticks++;
      for (const [key, arena] of arenas) {
        const departing = [];
        for (const [id, seat] of arena.seats) {
          if (!seat.socket && now >= seat.expires) {
            arena.seats.delete(id);
            departing.push(id);
          }
        }
        if (!arena.seats.size) { arenas.delete(key); continue; }
        // Identity is reserved during a disconnect, but an absent player must
        // never enter a new fight when the countdown reaches zero.
        if (arena.world.phase === 'countdown' && arena.world.time + STEP >= arena.world.startsAt - 1e-9) {
          for (const player of arena.world.players) {
            const seat = arena.seats.get(player.id);
            if (seat && seat.socket?.readyState !== WebSocket.OPEN) departing.push(player.id);
          }
        }
        if (departing.length) {
          Sim.removePlayers(arena.world, departing);
          syncRoster(arena);
          arena.sendAfterTick = true;
        }
        const peers = online(arena);
        if (peers.length) {
          const held = {};
          for (const seat of peers) {
            if (seat.dir && now - seat.inputAt > 4_000) {
              seat.dir = null;
              seat.tapDir = null;
              arena.sendAfterTick = true;
            }
            if (isParticipant(arena, seat.slot)) held[seat.slot] = seat.dir || seat.tapDir;
            seat.tapDir = null;
          }
          const world = arena.world;
          const phase = world.phase, eventId = world.nextEventId, before = world.time;
          const rush = world.rush;
          const moving = hasActiveMotion(world);
          const debris = world.debris.length, flames = world.fire.length, burns = world.itemBurns.length, pickups = world.loot.length;
          Sim.tick(world, rules, STEP, held);
          if (phase === 'countdown' && world.phase === 'playing') {
            arena.roundProfiles = world.players.map(({ id, team }) => ({ id, team, profile: arena.seats.get(id).profile }));
          }
          // Stationary fuses, flames, and recovery animations already have
          // timestamps. Send their gameplay boundaries at the simulation tick.
          const crossed = time => time > before && time <= world.time;
          const statusChanged = world.players.some(p => crossed(p.stunStartedAt) || crossed(p.stun) || crossed(p.safe));
          const bombStopped = world.bombs.some(bomb => crossed(bomb.stoppedAt));
          if (world.phase !== phase || world.nextEventId !== eventId || world.rush !== rush || statusChanged ||
              bombStopped || world.debris.length !== debris || world.fire.length !== flames || world.itemBurns.length !== burns ||
              world.loot.length !== pickups ||
              moving !== hasActiveMotion(world)) {
            arena.sendAfterTick = true;
          }
        }
        if (arena.world.mode === 'versus' && arena.world.result) {
          awardFinishedRound(arena);
          arena.nextRoundAt ??= now + CELEBRATION_MS;
          if (now >= arena.nextRoundAt) {
            newRound(arena, roundRandom, stageRandom);
            arena.sendAfterTick = true;
          }
        }
        // Run every overdue simulation step, then send only its newest state.
        if (peers.length && accumulator < STEP) {
          const interval = hasActiveMotion(arena.world) || arena.ackPending ? ACTIVE_SEND_TICKS : IDLE_SEND_TICKS;
          if (arena.sendAfterTick || arena.actionPending || ticks - arena.lastSendTick >= interval) {
            publish(arena);
            arena.sendAfterTick = false;
          }
        }
      }
    }
  }, 8);
  timer.unref();
  server.on('close', () => { clearInterval(timer); wss.close(); });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const scoreFile = process.env.SCORE_FILE || path.join(__dirname, '.normal-zone-scores.json');
  const server = makeServer({ scoreFile }).listen(port, host, function () {
    console.log('Normal Zone listening on ' + host + ':' + this.address().port);
  });
  process.on('SIGHUP', () => {
    console.log('Cleared matches and disconnected players', server.kickAll());
  });
}
module.exports = { makeServer };
