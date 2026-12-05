// Full baselines are sent as JSON. Both peers negotiate the binary format on join.
(function (root, build) {
  const api = build();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ArenaWire = api;
})(globalThis, () => {
  'use strict';
  const INPUT = 0x40, STATE = 0x80;
  const TIME = 1, SEATS = 2, PLAYERS = 4, REMOVED = 8, MAP = 16, EVENTS = 32, EXTRA = 64;
  const dirs = [null, 'up', 'right', 'down', 'left'];
  const actions = [null, 'bomb', 'punch'];
  const sounds = ['plant', 'blast', 'kick', 'pickup', 'ko', 'throw', 'punch', 'head', 'hurt', 'rock', 'scatter'];
  const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true });
  const maxBytes = 512 * 1024;
  const MAX_SLOTS = 6;

  function check(condition) {
    if (!condition) throw new RangeError('Invalid arena packet');
  }

  function slot(id) {
    check(Number.isInteger(id) && id >= 1 && id <= MAX_SLOTS);
    return id;
  }

  class Writer {
    constructor(size) {
      this.bytes = new Uint8Array(size);
      this.view = new DataView(this.bytes.buffer);
      this.pos = 0;
    }
    reserve(count) {
      const end = this.pos + count;
      if (end > this.bytes.length) {
        check(end <= maxBytes);
        const larger = new Uint8Array(Math.min(maxBytes, Math.max(end, this.bytes.length * 2)));
        larger.set(this.bytes);
        this.bytes = larger;
        this.view = new DataView(larger.buffer);
      }
    }
    byte(value) {
      this.reserve(1);
      this.bytes[this.pos++] = value;
    }
    uint(value) {
      check(Number.isSafeInteger(value) && value >= 0);
      while (value >= 128) {
        this.byte(128 + value % 128);
        value = Math.floor(value / 128);
      }
      this.byte(value);
    }
    float(value) {
      check(Number.isFinite(value));
      this.reserve(8);
      this.view.setFloat64(this.pos, value, true);
      this.pos += 8;
    }
    json(value) {
      const data = enc.encode(JSON.stringify(value));
      this.uint(data.length);
      this.reserve(data.length);
      this.bytes.set(data, this.pos);
      this.pos += data.length;
    }
    finish() { return this.bytes.subarray(0, this.pos); }
  }

  class Reader {
    constructor(data, limit = maxBytes) {
      this.view = ArrayBuffer.isView(data) ? new DataView(data.buffer, data.byteOffset, data.byteLength) : new DataView(data);
      check(this.view.byteLength > 0 && this.view.byteLength <= limit);
      this.pos = 0;
    }
    byte() { return this.view.getUint8(this.pos++); }
    uint() {
      let value = 0;
      for (let shift = 0; shift <= 49; shift += 7) {
        const byte = this.byte();
        value += (byte & 127) * 2 ** shift;
        if (byte < 128) {
          check(Number.isSafeInteger(value) && (shift === 0 || byte !== 0));
          return value;
        }
      }
      throw new RangeError('Invalid arena integer');
    }
    float() {
      const value = this.view.getFloat64(this.pos, true);
      this.pos += 8;
      check(Number.isFinite(value));
      return value;
    }
    json(size = this.uint()) {
      check(size <= this.view.byteLength - this.pos);
      const data = new Uint8Array(this.view.buffer, this.view.byteOffset + this.pos, size);
      this.pos += size;
      const value = JSON.parse(dec.decode(data));
      check(value && typeof value === 'object' && !Array.isArray(value));
      return value;
    }
    done() { check(this.pos === this.view.byteLength); }
  }

  function encodeInput(input) {
    const dir = dirs.indexOf(input.dir), action = actions.indexOf(input.action ?? null);
    check(dir >= 0 && action >= 0 && input.t === 'input' && input.round > 0 && input.seq > 0);
    const w = new Writer(18);
    w.byte(INPUT | action << 3 | dir);
    w.uint(input.round);
    w.uint(input.seq);
    return w.finish();
  }

  function decodeInput(data) {
    const r = new Reader(data, 17);
    const tag = r.byte(), dir = tag & 7, action = (tag >> 3) & 3;
    check((tag & 0xe0) === INPUT && dir < dirs.length && action < actions.length);
    const round = r.uint(), seq = r.uint();
    check(round > 0 && seq > 0);
    r.done();
    return { t: 'input', round, seq, dir: dirs[dir], action: actions[action] };
  }

  function sameSeats(seats, previous) {
    return previous && previous.length === seats.length &&
      seats.every((row, i) => row.length === 4 && previous[i].length === 4 && row.every((v, j) => v === previous[i][j]));
  }

  function writeSeats(w, seats) {
    check(seats.length <= MAX_SLOTS);
    w.byte(seats.length);
    for (const row of seats) {
      check(row.length === 4);
      const [id, seq, dir, ping] = row;
      const d = dirs.indexOf(dir);
      check(d >= 0);
      w.byte((slot(id) - 1) | d << 3 | (ping === null ? 0 : 64));
      w.uint(seq);
      if (ping !== null) w.uint(ping);
    }
  }

  function readSeats(r) {
    const count = r.byte(), rows = [];
    check(count <= MAX_SLOTS);
    for (let i = 0; i < count; i++) {
      const tag = r.byte(), d = tag >> 3 & 7;
      check(tag < 128 && d < dirs.length);
      rows.push([slot((tag & 7) + 1), r.uint(), dirs[d], tag & 64 ? r.uint() : null]);
    }
    return rows;
  }

  const fields = ['x', 'y', 'walk', 'dir', 'walking', 'moving'];

  function writePlayer(w, player) {
    let mask = 0, bits = 0, extra;
    for (const [key, value] of Object.entries(player)) {
      if (key === 'id') continue;
      const i = fields.indexOf(key);
      if (i >= 0 && i < 3 && Number.isFinite(value)) mask |= 1 << i;
      else if (key === 'dir' && dirs.includes(value)) { mask |= 8; bits |= dirs.indexOf(value); }
      else if ((key === 'walking' || key === 'moving') && typeof value === 'boolean') {
        mask |= 1 << i;
        if (value) bits |= 1 << i;
      } else {
        extra ??= Object.create(null);
        extra[key] = value;
      }
    }
    w.byte(slot(player.id));
    w.byte(mask | (extra ? 64 : 0));
    for (let i = 0; i < 3; i++) if (mask & (1 << i)) w.float(player[fields[i]]);
    if (mask & 56) w.byte(bits);
    if (extra) w.json(extra);
  }

  function readPlayer(r) {
    const id = slot(r.byte()), mask = r.byte(), player = { id };
    check(mask < 128);
    for (let i = 0; i < 3; i++) if (mask & (1 << i)) player[fields[i]] = r.float();
    if (mask & 56) {
      const bits = r.byte(), dir = bits & 7;
      check((bits & ~55) === 0 && dir < dirs.length);
      if (mask & 8) player.dir = dirs[dir];
      if (mask & 16) player.walking = !!(bits & 16);
      if (mask & 32) player.moving = !!(bits & 32);
    }
    return mask & 64 ? { ...r.json(), ...player } : player;
  }

  function packableMap(map) {
    const width = map?.[0]?.length;
    return Array.isArray(map) && map.length <= 255 && width > 0 && width <= 255 &&
      map.every(row => Array.isArray(row) && row.length === width &&
        row.every(tile => Number.isInteger(tile) && tile >= 0 && tile <= 3));
  }

  function writeMap(w, map) {
    w.byte(map.length);
    w.byte(map[0].length);
    let bits = 0, count = 0;
    for (const row of map) for (const tile of row) {
      bits |= tile << (2 * count++);
      if (count === 4) { w.byte(bits); bits = count = 0; }
    }
    if (count) w.byte(bits);
  }

  function readMap(r) {
    const height = r.byte(), width = r.byte();
    check(height && width && Math.ceil(height * width / 4) <= r.view.byteLength - r.pos);
    let cell = 0, bits = 0;
    return Array.from({ length: height }, () => Array.from({ length: width }, () => {
      if (cell++ % 4 === 0) bits = r.byte();
      const tile = bits & 3;
      bits >>= 2;
      return tile;
    }));
  }

  function knownEvents(events) {
    return Array.isArray(events) && events.length < 256 && events.every(e => e &&
      Object.keys(e).length === 4 && sounds.includes(e.type) && Number.isFinite(e.time) &&
      Number.isSafeInteger(e.id) && e.id >= 0 &&
      (e.playerId === null || (Number.isInteger(e.playerId) && e.playerId >= 1 && e.playerId <= MAX_SLOTS)));
  }

  // A blast tile fits in two varint bytes on the 21 × 13 board. Preserve the
  // authoritative footprint, including merged centers and the orientation of each end.
  const flameKinds = ['center', 'bar', 'end'];
  const flameAngles = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
  const packableCell = p => p && Number.isInteger(p.c) && p.c >= 0 && p.c < 32 &&
    Number.isInteger(p.r) && p.r >= 0 && p.r < 32;

  function packableFire(fire) {
    return Array.isArray(fire) && fire.length <= 255 && fire.every(wave =>
      wave && Object.keys(wave).length === 4 && Number.isSafeInteger(wave.id) && wave.id >= 0 &&
      Number.isFinite(wave.born) && Array.isArray(wave.origins) && wave.origins.length <= 1024 &&
      wave.origins.every(p => packableCell(p) && Object.keys(p).length === 2) &&
      Array.isArray(wave.tiles) && wave.tiles.length <= 1024 && wave.tiles.every(p =>
        packableCell(p) && Object.keys(p).length === 4 && flameKinds.includes(p.kind) && flameAngles.includes(p.angle)));
  }

  function writeFire(w, fire) {
    w.uint(fire.length);
    for (const wave of fire) {
      w.uint(wave.id);
      w.float(wave.born);
      w.uint(wave.origins.length);
      for (const p of wave.origins) w.uint(p.r * 32 + p.c);
      w.uint(wave.tiles.length);
      for (const p of wave.tiles) {
        const shape = flameKinds.indexOf(p.kind) * 4 + flameAngles.indexOf(p.angle);
        w.uint((p.r * 32 + p.c) * 16 + shape);
      }
    }
  }

  function readFire(r) {
    const count = r.uint();
    check(count <= 255);
    const fire = [];
    for (let i = 0; i < count; i++) {
      const id = r.uint(), born = r.float(), origins = [], tiles = [];
      const originCount = r.uint();
      check(originCount <= 1024);
      for (let j = 0; j < originCount; j++) {
        const cell = r.uint();
        check(cell < 1024);
        origins.push({ c: cell % 32, r: cell >> 5 });
      }
      const tileCount = r.uint();
      check(tileCount <= 1024);
      for (let j = 0; j < tileCount; j++) {
        const value = r.uint(), shape = value % 16;
        check(value < 16384 && shape < 12);
        const cell = value >> 4;
        tiles.push({ c: cell % 32, r: cell >> 5, kind: flameKinds[shape >> 2], angle: flameAngles[shape % 4] });
      }
      fire.push({ id, born, origins, tiles });
    }
    return fire;
  }

  // Bombs keep their order until they explode and newly planted IDs are
  // appended. Updating one flight should not resend every other bomb.
  function equalExcept(a, b, skip) {
    if (Object.keys(a).length !== Object.keys(b).length) return false;
    return Object.keys(a).every(k => {
      if (!Object.hasOwn(b, k)) return false;
      if (k === skip || a[k] === b[k]) return true;
      return Array.isArray(a[k]) && Array.isArray(b[k]) && a[k].length === b[k].length &&
        a[k].every((v, i) => v === b[k][i]);
    });
  }

  function bombDelta(bombs, previous) {
    if (!Array.isArray(bombs) || !previous?.length || !bombs.length) return null;
    const prior = new Map(previous.map(b => [b.id, b]));
    const current = new Set(bombs.map(b => b.id));
    if (prior.size !== previous.length || current.size !== bombs.length ||
        [...prior.keys(), ...current].some(id => !Number.isSafeInteger(id) || id <= 0)) return null;
    const ordered = previous.filter(b => current.has(b.id)).concat(bombs.filter(b => !prior.has(b.id)));
    if (bombs.some((b, i) => b.id !== ordered[i]?.id)) return null;
    const remove = previous.filter(b => !current.has(b.id)).map(b => b.id);
    const replace = [], progress = [];
    for (const b of bombs) {
      const old = prior.get(b.id);
      const motion = b.air ? 'air' : b.slide ? 'slide' : null;
      if (!old || !equalExcept(b, old, motion)) {
        replace.push(b);
        continue;
      }
      if (!motion) continue;
      const field = motion === 'air' ? 'age' : 'f';
      if (!old[motion] || !equalExcept(b[motion], old[motion], field)) replace.push(b);
      else if (b[motion][field] !== old[motion][field]) progress.push([b.id, b[motion][field]]);
    }
    return replace.length < bombs.length ? { remove, replace, progress } : null;
  }

  function writeBombDelta(w, { remove, replace, progress }) {
    w.uint(remove.length);
    for (const id of remove) w.uint(id);
    w.uint(progress.length);
    for (const [id, value] of progress) { w.uint(id); w.float(value); }
    if (replace.length) w.json({ bombs: replace });
    else w.uint(0);
  }

  function readBombDelta(r, previous) {
    check(Array.isArray(previous));
    const bombs = new Map(previous.map(b => [b.id, b]));
    const removals = r.uint();
    check(removals <= bombs.size);
    for (let i = 0; i < removals; i++) check(bombs.delete(r.uint()));
    const progress = r.uint();
    check(progress <= bombs.size);
    for (let i = 0; i < progress; i++) {
      const id = r.uint(), value = r.float();
      const b = bombs.get(id);
      check(b && (b.air || b.slide) && value >= 0);
      if (b.air) bombs.set(id, { ...b, air: { ...b.air, age: value } });
      else bombs.set(id, { ...b, slide: { ...b.slide, f: value } });
    }
    const size = r.uint();
    if (size) {
      const { bombs: replacement } = r.json(size);
      check(Array.isArray(replacement));
      for (const bomb of replacement) {
        check(bomb && Number.isSafeInteger(bomb.id) && bomb.id > 0);
        bombs.set(bomb.id, bomb);
      }
    }
    return [...bombs.values()];
  }

  function encodeState(packet, previousSeats = null, previousBombs = null) {
    check(packet.t === 'state' && !packet.world && packet.round > 0);
    const { changes, seats, players, removed } = packet;
    let mask = 0, extra, bombPatch, fire;
    for (const [key, value] of Object.entries(changes)) {
      if (key === 'time' && Number.isFinite(value)) mask |= TIME;
      else if (key === 'map' && packableMap(value)) mask |= MAP;
      else if (key === 'events' && knownEvents(value)) mask |= EVENTS;
      else if (key === 'fire' && packableFire(value)) { mask |= EXTRA; fire = value; }
      else {
        mask |= EXTRA;
        if (key === 'bombs') bombPatch = bombDelta(value, previousBombs);
        if (key !== 'bombs' || !bombPatch) { extra ??= Object.create(null); extra[key] = value; }
      }
    }
    if (!sameSeats(seats, previousSeats)) mask |= SEATS;
    if (players.length) mask |= PLAYERS;
    if (removed.length) mask |= REMOVED;
    check(players.length <= MAX_SLOTS && removed.length <= MAX_SLOTS);
    const w = new Writer(64);
    w.byte(STATE | mask);
    w.uint(packet.round);
    w.float(packet.clock);
    if (mask & TIME) w.float(changes.time);
    if (mask & SEATS) writeSeats(w, seats);
    if (mask & PLAYERS) {
      w.byte(players.length);
      for (const player of players) writePlayer(w, player);
    }
    if (mask & REMOVED) {
      w.byte(removed.length);
      for (const id of removed) w.byte(slot(id));
    }
    if (mask & MAP) writeMap(w, changes.map);
    if (mask & EVENTS) {
      w.byte(changes.events.length);
      for (const e of changes.events) {
        w.byte(sounds.indexOf(e.type) | (e.playerId ?? 0) << 4);
        w.uint(e.id);
        w.float(e.time);
      }
    }
    if (mask & EXTRA) {
      w.byte((bombPatch ? 1 : 0) | (fire ? 2 : 0) | (extra ? 4 : 0));
      if (bombPatch) writeBombDelta(w, bombPatch);
      if (fire) writeFire(w, fire);
      if (extra) w.json(extra);
    }
    return w.finish();
  }

  function decodeState(data, previousSeats = null, previousBombs = null) {
    const r = new Reader(data), tag = r.byte();
    check(tag & STATE);
    const round = r.uint(), clock = r.float();
    check(round > 0);
    const changes = {}, players = [], removed = [];
    if (tag & TIME) changes.time = r.float();
    const seats = tag & SEATS ? readSeats(r) : previousSeats;
    check(Array.isArray(seats));
    if (tag & PLAYERS) {
      const count = r.byte(); check(count <= MAX_SLOTS);
      for (let i = 0; i < count; i++) players.push(readPlayer(r));
    }
    if (tag & REMOVED) {
      const count = r.byte(); check(count <= MAX_SLOTS);
      for (let i = 0; i < count; i++) removed.push(slot(r.byte()));
    }
    if (tag & MAP) changes.map = readMap(r);
    if (tag & EVENTS) {
      const count = r.byte(), events = [];
      for (let i = 0; i < count; i++) {
        const flags = r.byte(), type = sounds[flags & 15], id = flags >> 4;
        check(type && id <= MAX_SLOTS);
        events.push({ id: r.uint(), type, playerId: id || null, time: r.float() });
      }
      changes.events = events;
    }
    let extra;
    if (tag & EXTRA) {
      const flags = r.byte();
      check(flags > 0 && flags <= 7);
      if (flags & 1) changes.bombs = readBombDelta(r, previousBombs);
      if (flags & 2) changes.fire = readFire(r);
      if (flags & 4) extra = r.json();
    }
    const allChanges = extra ? { ...extra, ...changes } : changes;
    r.done();
    return { t: 'state', round, clock, seats, changes: allChanges, players, removed };
  }

  return { VERSION: 4, encodeInput, decodeInput, encodeState, decodeState };
});
