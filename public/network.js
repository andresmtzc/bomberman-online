'use strict';

(() => {
  const STEP_MS = 1000 / 60;
  const HALF_LIFE_MS = 38;
  const MAX_FORECAST_MS = 1200;
  const REST_TOLERANCE = 3;
  const REMOTE_LEAD_MS = 6 * STEP_MS;
  const MAX_ROLL_MS = 320;
  const directions = new Set([null, 'up', 'down', 'left', 'right']);
  const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  const profileStorageKey = 'normal-zone-profile';
  const cleanName = value => [...value.normalize('NFC').replace(/[^\p{L}\p{N}\p{M} _-]/gu, '').replace(/ +/g, ' ').trim()].slice(0, 10).join('');

  function rememberProfile(profile) {
    try { localStorage.setItem(profileStorageKey, JSON.stringify(profile)); } catch { /* Storage can be disabled. */ }
  }

  function browserProfile() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(profileStorageKey)); } catch { /* Storage can be disabled. */ }
    const id = typeof saved?.id === 'string' && /^[a-f0-9]{32}$/.test(saved.id) ? saved.id : randomId();
    const profile = { id, name: typeof saved?.name === 'string' ? cleanName(saved.name) : '' };
    rememberProfile(profile);
    return profile;
  }

  // Replace only the fields that changed, keeping old samples immutable for
  // interpolation and reconciliation. WebSocket delivers deltas in order.
  function applyPacket(previous, packet) {
    if (packet.world) return packet.world;
    const players = new Map(previous.players.map(player => [player.id, player]));
    for (const id of packet.removed) players.delete(id);
    for (const patch of packet.players) players.set(patch.id, { ...players.get(patch.id), ...patch });
    return { ...previous, ...packet.changes, players: [...players.values()] };
  }

  // Sim.act replaces fields on the acting player or a bomb and can append an
  // event or a planted bomb. Terrain and all other world data are read-only.
  function actionPreview(world) {
    return { ...world, players: world.players.map(p => ({ ...p })),
      bombs: world.bombs.map(b => ({ ...b })), events: world.events.slice() };
  }

  function sameFlight(bomb, predicted) {
    const air = bomb?.air;
    return air && !air.laps && bomb.id === predicted.id && air.kind === predicted.kind &&
      air.c === predicted.c && air.r === predicted.r && air.toC === predicted.toC && air.toR === predicted.toR;
  }

  function closeRestPosition(player, rest) {
    const cell = value => Math.floor(value / BomberSim.TILE_SIZE);
    return cell(player.x) === cell(rest.x) && cell(player.y) === cell(rest.y) &&
      Math.hypot(player.x - rest.x, player.y - rest.y) <= REST_TOLERANCE;
  }

  class ArenaNetwork {
    constructor({ onStatus = () => {}, onEvent = () => {}, onFire = () => {}, onName = () => {}, onStep = () => {}, onPlayed = () => {},
      inviteOrigin = null, defaultGame = null, touchAssist = false } = {}) {
      this.onStatus = onStatus;
      this.onEvent = onEvent;
      this.onFire = onFire;
      this.onName = onName;
      this.onStep = onStep;
      this.onPlayed = onPlayed;
      this.touchAssist = touchAssist;
      const url = new URL(location.href);
      this.canonical = inviteOrigin ? new URL('/', inviteOrigin) : null;
      this.defaultGame = /^[a-f0-9]{32}$/.test(defaultGame || '') ? defaultGame : null;
      const requested = url.searchParams.get('g');
      this.selectGame(/^[a-f0-9]{32}$/.test(requested || '') ? requested : this.defaultGame || randomId());
      this.instance = randomId();
      this.profile = browserProfile();
      this.namePending = false;
      this.phase = 'connecting';
      this.slot = null;
      this.ping = null;
      this.samples = [];
      this.inputs = [];
      this.direction = null;
      this.rest = null;
      this.wallContact = null;
      this.seq = 0;
      this.retry = 0;
      this.round = 0;
      this.lastEvent = 0;
      this.jitter = 0;
      this.clockSamples = [];
      this.flights = new Map();
      this.kicks = new Map();
      this.smoothing = { x: 0, y: 0, at: 0 };
      this.closed = false;
      try { this.token = sessionStorage.getItem(this.storageKey); } catch { /* Storage can be disabled. */ }
    }

    selectGame(key) {
      const url = new URL(location.href);
      const short = this.canonical && key === this.defaultGame;
      url.searchParams.delete('new');
      if (short && url.origin === this.canonical.origin) url.searchParams.delete('g');
      else url.searchParams.set('g', key);
      if (url.href !== location.href) history.replaceState(null, '', url);
      const invite = new URL(this.canonical ?? url);
      if (!short) invite.searchParams.set('g', key);
      this.inviteUrl = invite.href;
      this.game = key;
      this.storageKey = 'normal-zone-seat:' + key;
    }

    setName(value) {
      const name = cleanName(value) || this.profile.name;
      if (name === this.profile.name) return name;
      this.profile.name = name;
      rememberProfile(this.profile);
      this.namePending = true;
      if (this.phase === 'online') this.sendName();
      return name;
    }

    sendName() {
      if (this.socket?.readyState !== WebSocket.OPEN) return;
      this.socket.send(JSON.stringify({ t: 'name', name: this.profile.name }));
      this.namePending = false;
    }

    status() {
      const peers = this.latest?.seats || [];
      const world = this.latest?.world;
      this.onStatus({
        phase: this.phase, slot: this.slot, ping: this.ping, players: peers.length,
        spectating: Boolean(this.spectating),
        connectedSlots: peers.map(peer => peer[0]), inviteUrl: this.inviteUrl,
        pings: Object.fromEntries(peers.map(peer => [peer[0], peer[3]])),
        canRestart: this.phase === 'online' && world?.mode === 'practice'
      });
    }

    connect() {
      if (this.closed || this.socket) return;
      this.phase = this.latest ? 'reconnecting' : 'connecting';
      this.status();
      const url = new URL('/play', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(url);
      socket.binaryType = 'arraybuffer';
      const codec = window.ArenaWire;
      this.wire = null;
      this.socket = socket;
      let lastResponse = performance.now(), lastState = lastResponse;
      const heartbeat = setInterval(() => {
        const now = performance.now();
        const stateStalled = this.phase === 'online' && !globalThis.document?.hidden && now - lastState > 8_000;
        if (socket.readyState === WebSocket.OPEN && (stateStalled || now - lastResponse > 25_000)) socket.close();
      }, 2_000);
      socket.onopen = () => {
        if (this.closed || this.socket !== socket) return;
        socket.send(JSON.stringify({ t: 'join', game: this.game, token: this.token, instance: this.instance,
          matchmaking: 1, profileId: this.profile.id, name: this.profile.name, wire: codec?.VERSION,
          touchAssist: this.touchAssist || undefined, watch: this.spectating || undefined }));
      };
      socket.onmessage = ({ data }) => {
        if (this.closed || this.socket !== socket) return;
        lastResponse = performance.now();
        let packet;
        try {
          packet = typeof data === 'string' ? JSON.parse(data) : this.wire.decodeState(data, this.latest?.seats, this.latest?.world.bombs);
        } catch {
          socket.close(4000, 'Could not read update');
          return;
        }
        if (packet.t === 'joined') {
          if (/^[a-f0-9]{32}$/.test(packet.game || '') && packet.game !== this.game) this.selectGame(packet.game);
          this.wire = codec && packet.wire === codec.VERSION ? codec : null;
          this.token = packet.token;
          this.slot = packet.slot;
          this.spectating = Boolean(packet.spectating);
          this.direction = null;
          this.rest = null;
          this.wallContact = null;
          this.flights.clear();
          this.kicks.clear();
          this.seq = 0;
          this.inputs = [];
          this.samples = [];
          this.smoothing = { x: 0, y: 0, at: lastResponse };
          this.retry = 0;
          try {
            if (this.spectating) sessionStorage.removeItem(this.storageKey);
            else sessionStorage.setItem(this.storageKey, this.token);
          } catch { /* Continue without persistence. */ }
          if (this.namePending && !this.spectating) this.sendName();
          else if (!this.spectating && typeof packet.name === 'string' && packet.name !== this.profile.name) {
            this.profile.name = cleanName(packet.name);
            rememberProfile(this.profile);
            this.onName(this.profile.name);
          }
        } else if (packet.t === 'state') {
          lastState = lastResponse;
          this.accept(packet, lastResponse);
        } else if (packet.t === 'probe' && Number.isSafeInteger(packet.nonce)) {
          socket.send(JSON.stringify({ t: 'probe-ack', nonce: packet.nonce }));
        } else if (packet.t === 'kids-enabled') {
          this.onEvent({ type: 'kids-enabled' });
        } else if (packet.t === 'played-count') {
          this.onPlayed(packet.count);
        } else if (packet.t === 'recap-ready') {
          this.finishRecap?.(/^[a-f0-9]{48}$/.test(packet.token || '') ? packet.token : null);
        } else if (packet.t === 'full') {
          this.phase = 'full';
          this.slot = null;
          this.status();
        }
      };
      socket.onclose = ({ code }) => {
        clearInterval(heartbeat);
        if (this.socket !== socket) return;
        this.finishRecap?.(null);
        this.socket = null;
        if (code === 4002) {
          const notify = this.onStatus;
          this.leave();
          this.onStatus = notify;
          this.phase = 'kicked';
          this.status();
          return;
        }
        if (this.closed || this.phase === 'full') return;
        this.direction = null;
        this.rest = null;
        this.inputs = [];
        this.phase = this.latest ? 'reconnecting' : 'offline';
        this.status();
        this.retryTimer = setTimeout(() => this.connect(), Math.min(3000, 250 * 2 ** this.retry++));
      };
    }

    accept(packet, now) {
      const prev = this.samples.at(-1);
      const reset = !prev || this.round !== packet.round;
      if (!packet.world && reset) return;
      const world = applyPacket(prev?.world, packet);
      const resume = prev && (now - prev.at > MAX_FORECAST_MS || Math.abs(world.time - prev.world.time) * 1000 > MAX_FORECAST_MS);
      const oldPlayer = this.direction && !reset && !resume && this.projectLocal(prev, now);
      if (reset) {
        const reconnected = !prev && this.latest && this.round === packet.round;
        this.samples = [];
        this.inputs = [];
        this.jitter = 0;
        this.lastEvent = reconnected ? world.nextEventId - 1 : 0;
        this.smoothing = { x: 0, y: 0, at: now };
      } else {
        const variation = Math.abs((now - prev.at) - (packet.clock - prev.clock));
        this.jitter = .9 * this.jitter + .1 * Math.min(variation, 80);
      }
      const own = packet.seats.find(peer => peer[0] === this.slot);
      this.ping = own?.[3] ?? null;
      const ack = own?.[1] || 0;
      const acknowledged = this.inputs.filter(command => command.seq <= ack);
      const acknowledgedSounds = acknowledged.filter(command => command.sound).map(command => command.sound);
      this.inputs = this.inputs.filter(command => command.seq > ack);
      const authoritative = world.players.find(player => player.id === this.slot);
      const rebase = reset || resume || prev.world.phase !== world.phase;
      // An unacknowledged release freezes the drawn player while earlier
      // movement packets drain. Once confirmed, only a small visual difference
      // inside the same legal tile can persist. All gameplay uses server state.
      const rest = this.rest;
      if (rest && (rebase || !authoritative || !authoritative.life || world.result ||
          authoritative.life !== rest.life || authoritative.stun !== rest.stun ||
          !BomberSim.canEnter(world, authoritative, rest.x, rest.y) ||
          (ack >= rest.seq && !closeRestPosition(authoritative, rest)))) {
        this.rest = null;
      }
      if (rebase) this.remoteClock = null;
      const clocks = this.predictionClocks(world, authoritative, now, prev, rebase);
      if (rebase) this.flights.clear();
      if (rebase) this.kicks.clear();
      for (const [id, flight] of this.flights) {
        if (!world.bombs.some(b => sameFlight(b, flight))) this.flights.delete(id);
      }
      for (const command of acknowledged) {
        if (!command.flight || rebase) continue;
        const confirmed = world.bombs.find(b => sameFlight(b, command.flight));
        if (!confirmed) continue;
        // Gradually absorb the phase difference over this confirmed arc.
        // Bounces, landings and explosions are taken directly from the server.
        const air = confirmed.air;
        const age = air.age + Math.max(0, now - clocks.presentAt) / 1000;
        const predictedAge = Math.min(air.duration, (now - command.at) / 1000);
        if (predictedAge > age && age < air.duration) {
          const leadFraction = (predictedAge - age) / (air.duration - age);
          this.flights.set(confirmed.id, { ...command.flight, leadFraction });
        }
      }
      const sample = {
        at: now, clock: packet.clock, world, seats: packet.seats, ack, dir: own?.[2] || null,
        ...clocks
      };
      this.samples.push(sample);
      if (this.samples.length > 16) this.samples.shift();
      this.latest = sample;
      this.round = packet.round;
      this.reconcileKicks(sample, authoritative, now);
      if (this.direction && !rebase && oldPlayer && authoritative && !world.result && authoritative.life > 0 &&
          oldPlayer.life === authoritative.life && oldPlayer.stun === authoritative.stun) {
        const fresh = this.projectLocal(sample, now);
        const elapsed = now - this.smoothing.at;
        const decay = 2 ** (-elapsed / HALF_LIFE_MS);
        const x = oldPlayer.x + this.smoothing.x * decay - fresh.x;
        const y = oldPlayer.y + this.smoothing.y * decay - fresh.y;
        this.smoothing = Math.hypot(x, y) < 12
          ? { x, y, at: now } : { x: 0, y: 0, at: now };
      } else {
        this.smoothing = { x: 0, y: 0, at: now };
      }
      const membership = packet.seats.map(s => s[0] + ':' + s[3]).join(',');
      const statusKey = [packet.round, membership, world.mode, world.result, this.slot, this.spectating].join('/');
      if (this.phase !== 'online' || statusKey !== this.statusKey) {
        this.phase = 'online';
        this.statusKey = statusKey;
        this.status();
      }
      if (reset && this.direction) this.sendInput(null);
      const visible = !globalThis.document?.hidden;
      const missedFire = reset ? null : packet.missedFire;
      if (visible && (rebase || packet.world || missedFire || Object.hasOwn(packet.changes || {}, 'fire'))) {
        this.onFire(missedFire ? [...missedFire, ...world.fire] : world.fire, packet.round, world.time, Boolean(rebase));
      }
      let events = world.events;
      if (missedFire?.length) {
        // A same-round gap can reset movement prediction while its latest
        // blasts are still fresh. Merge their IDs with the ordinary audio log
        // so the age check and event cursor handle both sources identically.
        const blasts = missedFire.filter(w => Number.isSafeInteger(w.id) && w.id > this.lastEvent && w.tiles.length)
          .map(w => ({ id: w.id, type: 'blast', playerId: null, time: w.born }));
        events = [...events, ...blasts].sort((a, b) => a.id - b.id);
      }
      const presentedTime = world.time + Math.max(0, now - sample.presentAt) / 1000;
      for (const event of events) {
        if (event.id > this.lastEvent) {
          this.lastEvent = event.id;
          if (event.type === 'blast' && (!visible || presentedTime - event.time > BomberSim.FIRE_REPLAY_SECONDS)) continue;
          const boot = event.type === 'kick' && event.bombId != null;
          const kick = boot && event.playerId === this.slot && this.kicks.get(event.bombId);
          if (kick?.soundPending) {
            kick.soundPending = false;
            continue;
          }
          const echoed = !boot && event.playerId === this.slot ? acknowledgedSounds.indexOf(event.type) : -1;
          if (echoed !== -1) {
            acknowledgedSounds.splice(echoed, 1);
            continue;
          }
          this.onEvent(event);
        }
      }
    }

    // Map an authoritative simulation tick to when the input it reflects was
    // on this client's clock. The lower quartile discounts queued packets and
    // a single atypically fast handshake. Slew the estimate while moving so a
    // delivery burst or changing RTT cannot speed up or stop a held direction.
    predictionClocks(world, player, now, previous, reset) {
      const tickMs = world.time * 1000;
      const rtt = Math.min(600, this.ping ?? 0);
      if (reset) {
        // Admission, resume and round boundaries publish outside the normal
        // fixed-tick cadence. Seed the estimate without weighting that packet.
        this.clockSamples = [];
        this.inputOffset = now - tickMs - rtt;
        return { anchor: now - rtt, presentAt: now };
      }
      const firstRegular = !this.clockSamples.length;
      this.clockSamples.push(now - tickMs);
      if (this.clockSamples.length > 64) this.clockSamples.shift();
      const sorted = [...this.clockSamples].sort((a, b) => a - b);
      const arrivalOffset = sorted[Math.floor((sorted.length - 1) / 4)];
      const target = arrivalOffset - rtt;
      const idle = !this.direction && !player?.walking && !this.inputs.length;
      if (firstRegular || idle || world.phase === 'countdown') {
        this.inputOffset = target;
      } else {
        const maxChange = Math.max(0, world.time - previous.world.time) * 25;
        this.inputOffset += Math.max(-maxChange, Math.min(maxChange, target - this.inputOffset));
      }
      // A sudden shorter route can prove an old offset impossible. A snapshot
      // and the input it reflects both predate its arrival on this client.
      return { anchor: Math.min(now, tickMs + this.inputOffset), presentAt: Math.min(now, tickMs + arrivalOffset) };
    }

    setDirection(dir) {
      if (dir !== null && !this.latest?.world.players.some(player => player.id === this.slot && player.life)) return;
      if (directions.has(dir) && dir !== this.direction) {
        const now = performance.now();
        const pose = (!dir || this.rest) && this.phase === 'online' && this.latest && this.displayLocal(this.latest, now);
        if (dir && this.rest && pose) {
          const physics = this.projectLocal(this.latest, now);
          this.smoothing = { x: pose.x - physics.x, y: pose.y - physics.y, at: now };
        }
        this.rest = null;
        this.wallContact = null;
        this.direction = dir;
        if (this.phase === 'online') {
          this.sendInput(null);
          if (dir && this.latest) {
            const player = this.projectLocal(this.latest, now);
            if (player && BomberSim.canAct(this.latest.world, player)) this.onStep(this.slot, dir, now);
            this.observeKick(this.latest, player, now);
          }
          if (!dir && pose && pose.life && !this.latest.world.result) {
            this.rest = { x: pose.x, y: pose.y, dir: pose.dir, life: pose.life, stun: pose.stun, seq: this.seq };
            this.smoothing = { x: 0, y: 0, at: now };
          }
        }
      }
    }

    action(kind) {
      if (this.phase === 'online' && (kind === 'bomb' || kind === 'punch')) this.sendInput(kind);
    }

    sendInput(action) {
      if (this.socket?.readyState !== WebSocket.OPEN) return;
      const world = this.latest?.world;
      if (!world || world.result || !world.players.some(player => player.id === this.slot && player.life)) return;
      if (this.inputs.length >= 256 || this.socket.bufferedAmount > 64 * 1024) {
        this.socket.close();
        return;
      }
      const command = { t: 'input', round: this.round, seq: ++this.seq, dir: this.direction, action };
      const at = performance.now();
      let sound, flight, facing;
      if (action && at - this.latest.at < MAX_FORECAST_MS) {
        const preview = actionPreview(this.frame(false));
        const player = preview.players.find(p => p.id === this.slot);
        const position = this.projectLocal(this.latest, at);
        facing = command.dir || position.dir;
        Object.assign(player, { x: position.x, y: position.y, dir: facing });
        const eventCount = preview.events.length;
        const launched = BomberSim.act(preview, this.slot, action);
        if (launched) {
          const { kind, c, r, toC, toR } = launched.air;
          flight = { id: launched.id, kind, c, r, toC, toR };
        }
        const event = preview.events[eventCount];
        if (event && ['plant', 'throw', 'punch'].includes(event.type)) sound = event.type;
      }
      this.inputs.push({ ...command, at, sound, flight, facing });
      this.socket.send(this.wire ? this.wire.encodeInput(command) : JSON.stringify(command));
      if (sound) this.onEvent({ id: null, type: sound, playerId: this.slot, time: world.time, predicted: true });
    }

    restart() {
      if (this.phase === 'online' && this.latest?.world.mode === 'practice' && this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ t: 'restart' }));
      }
    }

    projectLocal(sample, now) {
      const original = sample?.world.players.find(p => p.id === this.slot);
      if (!original) return null;
      const player = { ...original };
      if (sample.world.result || this.phase !== 'online') return player;
      const anchor = sample.anchor;
      const end = Math.min(now, anchor + MAX_FORECAST_MS);
      let time = anchor, dir = sample.dir;
      const world = { ...sample.world };
      const bombs = sample.world.bombs;
      const dynamicBombs = bombs.some(b => b.slide || this.kicks.has(b.id));
      const advance = until => {
        while (time < until - .001) {
          const dt = Math.min(STEP_MS, until - time);
          time += dt;
          world.time = Math.max(0, sample.world.time + (time - sample.presentAt) / 1000);
          // The replay clock tracks when inputs reach the simulation. Advance
          // bomb collision tiles on that clock before trying the next step.
          if (dynamicBombs && dir) world.bombs = bombs.map(b => this.rollAt(sample, b, time, anchor));
          BomberSim.predictMove(world, player, dir, dt / 1000);
        }
      };
      for (const change of this.inputs) {
        if (change.at > end) break;
        advance(Math.max(time, change.at));
        dir = change.dir;
        // A tap can turn the bomber and be released between two movement ticks.
        if (dir && BomberSim.canAct(world, player)) player.dir = dir;
      }
      advance(end);
      return player;
    }

    displayLocal(sample, now) {
      const server = sample.world.players.find(p => p.id === this.slot);
      if (this.rest) {
        return { ...server, x: this.rest.x, y: this.rest.y, walking: false, moving: false, walk: 0,
          dir: sample.ack >= this.rest.seq ? server.dir : this.rest.dir };
      }
      const local = this.projectLocal(sample, now);
      const dir = this.direction;
      if (dir && sample.dir === dir && server?.walking && !server.moving && local?.walking &&
          !this.inputs.some(input => input.dir !== dir)) {
        // A partial replay step can fit in the gap before a wall even when a
        // full server tick cannot. Hold the confirmed position at that wall
        // and keep the walk cycle on the continuous display clock.
        const probe = BomberSim.predictMove({ ...sample.world, bombs: [] }, { ...server }, dir, STEP_MS / 1000);
        if (probe.walking && !probe.moving) {
          const { x, y } = server;
          if (!this.wallContact || this.wallContact.round !== this.round ||
              this.wallContact.x !== x || this.wallContact.y !== y) {
            this.wallContact = { x, y, round: this.round, at: now, walk: local.walk };
          }
          return { ...local, x, y, moving: false, walk: this.wallContact.walk + (now - this.wallContact.at) / 1000 };
        }
      }
      this.wallContact = null;
      if (local && (this.smoothing.x || this.smoothing.y)) {
        const decay = 2 ** (-(now - this.smoothing.at) / HALF_LIFE_MS);
        const x = local.x + this.smoothing.x * decay, y = local.y + this.smoothing.y * decay;
        if (BomberSim.canEnter(sample.world, local, x, y)) { local.x = x; local.y = y; }
      }
      return local;
    }

    observeKick(sample, player, now) {
      if (!this.direction || !player?.kick || now - sample.at >= MAX_FORECAST_MS) return;
      const contact = BomberSim.predictKick(sample.world, player, this.direction);
      if (!contact) return;
      const { bomb, slide } = contact;
      const old = this.kicks.get(bomb.id);
      if (old && old.c === bomb.c && old.r === bomb.r && old.dir === this.direction &&
          (!old.rejected || old.seq === this.seq)) return;
      this.kicks.set(bomb.id, {
        c: bomb.c, r: bomb.r, slide, dir: this.direction, seq: this.seq, at: now,
        x: player.x, y: player.y, confirmed: false, rejected: false, soundPending: true
      });
      this.onEvent({ id: null, type: 'kick', playerId: this.slot, bombId: bomb.id, time: sample.world.time, predicted: true });
    }

    reconcileKicks(sample, player, now) {
      for (const [id, kick] of this.kicks) {
        const bomb = sample.world.bombs.find(b => b.id === id);
        const origin = bomb && bomb.c === kick.c && bomb.r === kick.r;
        if ((!kick.confirmed || kick.rejected) && now - kick.at > MAX_FORECAST_MS) { this.kicks.delete(id); continue; }
        if (kick.rejected) continue;
        const { dx, dy } = kick.slide;
        if (bomb?.slide?.dx === dx && bomb.slide.dy === dy &&
            (dx ? bomb.r === kick.r : bomb.c === kick.c) && (bomb.c - kick.c) * dx + (bomb.r - kick.r) * dy >= 0) {
          kick.confirmed = true;
          continue;
        }
        // An older in-flight snapshot can still show the bomb at rest.
        // Reject immediately on changed geometry or once authority has simulated contact.
        const available = origin && !bomb.air && !bomb.slide && player &&
          BomberSim.predictKick(sample.world, { ...player, x: kick.x, y: kick.y }, kick.dir)?.bomb.id === id;
        if (!available || kick.confirmed || (sample.ack >= kick.seq && sample.anchor >= kick.at + STEP_MS)) kick.rejected = true;
      }
    }

    rollAt(sample, source, now, start) {
      const rate = BomberSim.SLIDE_TILES_PER_SECOND / 1000;
      const kick = this.kicks.get(source.id);
      let slide = source.slide;
      let elapsed = Math.max(0, now - start);
      if (kick && !kick.rejected) {
        if (kick.confirmed && slide) {
          // Keep the phase the kicker has already seen across tile boundaries.
          const covered = (source.c - kick.c) * slide.dx + (source.r - kick.r) * slide.dy + slide.f;
          elapsed = Math.max(elapsed, now - kick.at - covered / rate);
        } else if (!slide && source.c === kick.c && source.r === kick.r && now >= kick.at && now - kick.at < MAX_FORECAST_MS) {
          slide = kick.slide;
          elapsed = now - kick.at;
        }
      }
      return slide ? BomberSim.predictRoll(sample.world, source, slide, Math.min(MAX_ROLL_MS, elapsed) * rate) : source;
    }

    presentKicks(world, sample, now) {
      this.observeKick(sample, world.players.find(p => p.id === this.slot), now);
      if (!this.kicks.size && !world.bombs.some(b => b.slide)) return world;
      world.bombs = world.bombs.map((b, i) => {
        if (b.air) return b;
        // Action previews can append a provisional plant. Use the accepted
        // bomb for occupancy and keep the authoritative snapshot unchanged.
        const source = sample.world.bombs[i];
        return source?.id === b.id ? this.rollAt(sample, source, now, sample.presentAt) : b;
      });
      return world;
    }

    frame(showKicks = true) {
      const latest = this.latest;
      if (!latest) return null;
      if (this.phase !== 'online' || latest.world.result) return latest.world;
      const now = performance.now();
      const since = Math.max(0, now - latest.at);
      // A small playout buffer handles normal jitter. Slew its clock through
      // a delivery burst so confirmed straight-line movement stays continuous.
      const delay = Math.min(50, STEP_MS + this.jitter);
      const estimate = latest.clock + Math.max(0, now - latest.presentAt) - delay;
      const dt = Math.max(0, now - (this.remoteAt ?? now));
      let target = estimate;
      if (this.remoteClock == null || dt >= 250) {
        this.remotePoses = new Map();
      } else {
        const natural = this.remoteClock + dt;
        target = natural + Math.max(-.15 * dt, Math.min(.25 * dt, estimate - natural));
      }
      const targetClock = Math.min(latest.clock + REMOTE_LEAD_MS, Math.max(this.remoteClock ?? estimate, target));
      this.remoteAt = now;
      this.remoteClock = targetClock;
      const after = this.samples.find(sample => sample.clock >= targetClock) || latest;
      const before = this.samples[Math.max(0, this.samples.indexOf(after) - 1)];
      const mix = Math.max(0, Math.min(1, (targetClock - before.clock) / (after.clock - before.clock || 1)));
      const world = { ...latest.world };
      const elapsed = Math.max(0, Math.min(now - latest.presentAt, MAX_FORECAST_MS)) / 1000;
      world.time += elapsed;
      world.players = world.players.map(player => {
        if (player.id === this.slot) return this.displayLocal(latest, now);
        let pose = player;
        if (targetClock >= latest.clock) {
          // Bridge up to 100 ms only for a confirmed moving opponent. Use the
          // shared collision rules and leave attacks and impacts authoritative.
          if (player.moving && player.walking && player.life && player.stun <= latest.world.time) {
            pose = BomberSim.predictMove(latest.world, { ...player }, player.dir, (targetClock - latest.clock) / 1000);
          }
        } else {
          const a = before.world.players.find(p => p.id === player.id);
          const b = after.world.players.find(p => p.id === player.id);
          if (a && b && a.color === b.color && a.life === b.life && player.life === b.life && a.stun === b.stun && b.stun === player.stun) {
            const x = a.x + (b.x - a.x) * mix, y = a.y + (b.y - a.y) * mix;
            if (BomberSim.canEnter(latest.world, player, x, y)) {
              pose = { ...player, x, y, walk: a.walk + (b.walk - a.walk) * mix, walking: b.walking, dir: b.dir };
            }
          }
        }
        // When a hidden stop or turn disproves the forecast, catch up at a
        // bounded visual speed. Normal motion passes through at its full speed.
        const previous = this.remotePoses.get(player.id);
        if (previous && player.life && player.stun <= latest.world.time && previous.life === player.life &&
            previous.stun === player.stun && previous.color === player.color) {
          const dx = pose.x - previous.x, dy = pose.y - previous.y;
          const distance = Math.hypot(dx, dy);
          const maxStep = (110 + 16 * (player.speed - 1)) * dt / 1000;
          if (distance > maxStep && distance <= BomberSim.TILE_SIZE) {
            const x = previous.x + dx * maxStep / distance, y = previous.y + dy * maxStep / distance;
            if (BomberSim.canEnter(latest.world, player, x, y)) pose = { ...pose, x, y };
          }
        }
        this.remotePoses.set(player.id, pose);
        return pose;
      });
      world.bombs = world.bombs.map(bomb => {
        if (bomb.air) {
          const air = bomb.air;
          const age = air.age + elapsed;
          const lead = this.flights.get(bomb.id)?.leadFraction || 0;
          const visualAge = age + lead * Math.max(0, air.duration - age);
          return { ...bomb, air: BomberSim.predictAir(world.map, air, visualAge) };
        }
        if (bomb.slide) return { ...bomb, slide: { ...bomb.slide, f: Math.min(1, bomb.slide.f + elapsed * BomberSim.SLIDE_TILES_PER_SECOND) } };
        return bomb;
      });
      // Give immediate visual feedback for one-shot actions. Rebuild their
      // provisional result from the latest authority until the input is acked.
      const pending = this.inputs.filter(command => command.action);
      if (since < MAX_FORECAST_MS && pending.length && world.players.some(player => player.id === this.slot && player.life)) {
        const preview = actionPreview(world);
        const player = preview.players.find(p => p.id === this.slot);
        for (const command of pending) {
          const position = this.projectLocal(latest, command.at);
          Object.assign(player, { x: position.x, y: position.y, dir: command.facing || command.dir || position.dir });
          preview.time = Math.max(latest.world.time, world.time - (now - command.at) / 1000);
          const launched = BomberSim.act(preview, this.slot, command.action);
          if (launched) {
            const age = Math.max(0, (now - command.at) / 1000);
            launched.air.age = Math.min(launched.air.duration, age);
            player.action.born = world.time - age;
          }
        }
        const local = world.players.find(p => p.id === this.slot);
        Object.assign(player, { x: local.x, y: local.y, dir: local.dir });
        preview.time = world.time;
        return showKicks ? this.presentKicks(preview, latest, now) : preview;
      }
      return showKicks ? this.presentKicks(world, latest, now) : world;
    }

    close() {
      this.closed = true;
      clearTimeout(this.retryTimer);
      this.socket?.close();
    }

    requestRecap() {
      const socket = this.socket;
      if (socket?.readyState !== WebSocket.OPEN) return Promise.resolve(null);
      return new Promise(resolve => {
        const timeout = setTimeout(() => this.finishRecap?.(null), 1000);
        this.finishRecap = token => {
          clearTimeout(timeout);
          this.finishRecap = null;
          resolve(token);
        };
        try { socket.send(JSON.stringify({ t: 'leave-recap' })); }
        catch { this.finishRecap(null); }
      });
    }

    leave() {
      this.closed = true;
      clearTimeout(this.retryTimer);
      this.finishRecap?.(null);
      const socket = this.socket;
      this.socket = null;
      if (socket && socket.readyState <= WebSocket.OPEN) socket.close(4001, 'Left game');
      this.phase = 'left';
      this.token = null;
      this.slot = null;
      this.ping = null;
      this.latest = null;
      this.direction = null;
      this.rest = null;
      this.inputs = [];
      this.samples = [];
      this.onStatus = this.onEvent = this.onFire = () => {};
      try { sessionStorage.removeItem(this.storageKey); } catch { /* Storage can be disabled. */ }
    }
    takeSeat() {
      if (this.spectating && this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ t: 'take-seat' }));
      }
    }

    touchAction(action) {
      const world = this.latest?.world;
      if (this.touchAssist && !this.spectating && world &&
          (world.mode === 'practice' || world.phase === 'countdown') && this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ t: 'tap', action }));
      }
    }
  }
  window.ArenaNetwork = ArenaNetwork;
})();
