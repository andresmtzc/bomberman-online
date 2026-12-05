'use strict';

const { randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { createRecapHistory, ownerFor, sessionIdPattern } = require('./recap-history');

const accessMs = 60 * 60 * 1000;

function createSessionRecaps(directory) {
  const access = new Map();
  const issued = new WeakMap();
  const history = createRecapHistory(directory);

  function beginRound(arena) {
    arena.recap ??= { members: new Map(), owners: new Set(), clips: [] };
    return arena.world.players.map(({ id, team, color }) => {
      const { profile, historyOwner } = arena.seats.get(id);
      if (historyOwner) arena.recap.owners.add(historyOwner);
      let standing = arena.recap.members.get(profile);
      if (!standing) {
        standing = { profile, wins: 0 };
        arena.recap.members.set(profile, standing);
      }
      standing.color = color;
      return { id, team, profile, standing };
    });
  }

  function recordWin(participants, world) {
    if (world.result !== 'winner') return;
    for (const { id, team, standing } of participants) {
      if (world.teamMode ? team === world.winnerTeam : id === world.winner) standing.wins++;
    }
  }

  function standingsFor(recap) {
    const ranked = [...recap.members.values()].sort((a, b) => b.wins - a.wins);
    let rank = 1;
    return ranked.map((player, i) => {
      if (i && player.wins < ranked[i - 1].wins) rank = i + 1;
      return { rank, name: player.profile.name, color: player.color, wins: player.wins };
    });
  }

  function save(arena) {
    const recap = arena.recap;
    if (recap) recap.completedAt = new Date().toISOString();
    if (!recap?.owners.size) return;
    history.save({ id: arena.sessionId, completedAt: recap.completedAt, owners: [...recap.owners],
      standings: standingsFor(recap), clips: recap.clips.slice() });
  }

  function addClip(arena, clip) {
    if (!arena.recap) return;
    arena.recap.clips.push(clip);
    save(arena);
  }

  function grant(arena, seat, connection = seat) {
    if (!arena.recap?.members.has(seat.profile)) return null;
    const now = Date.now();
    for (const [key, recap] of access) if (recap.expiresAt <= now) access.delete(key);
    const token = randomBytes(24).toString('hex');
    access.delete(issued.get(connection));
    issued.set(connection, token);
    access.set(token, { id: arena.sessionId, completedAt: arena.recap.completedAt || new Date(now).toISOString(),
      expiresAt: now + accessMs, standings: standingsFor(arena.recap), clips: arena.recap.clips.slice() });
    return token;
  }

  function sendJson(req, res, value) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(value));
  }

  function sendRecap(req, res, recap) {
    const clips = recap.clips.map(({ round, stageName, winners, unranked }) => ({ round, stageName, winners, unranked }));
    sendJson(req, res, { id: recap.id, completedAt: recap.completedAt, standings: recap.standings, clips });
  }

  async function sendReplay(req, res, file) {
    if (!file) { res.writeHead(404).end(); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Content-Length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  async function serve(req, res, pathname) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (pathname.startsWith('/api/recap/shared/')) {
      const [, key, index] = /^\/api\/recap\/shared\/([a-f0-9]{48})(?:\/replays\/(0|[1-9]\d*))?$/.exec(pathname) || [];
      const recap = history.shared(key);
      if (!recap) { res.writeHead(404).end(); return; }
      if (index === undefined) sendRecap(req, res, recap);
      else await sendReplay(req, res, history.replayFile(recap.clips[Number(index)]));
      return;
    }
    if (pathname === '/api/recap/history' || pathname.startsWith('/api/recap/history/')) {
      const owner = ownerFor(req);
      if (!owner) { res.writeHead(404).end(); return; }
      if (pathname === '/api/recap/history') { sendJson(req, res, { sessions: history.list(owner) }); return; }
      const [, id, index] = /^\/api\/recap\/history\/([^/]+)(?:\/replays\/(0|[1-9]\d*))?$/.exec(pathname) || [];
      const recap = sessionIdPattern.test(id || '') && history.lookup(owner, id);
      if (!recap) { res.writeHead(404).end(); return; }
      if (index === undefined) sendRecap(req, res, recap);
      else await sendReplay(req, res, history.replayFile(recap.clips[Number(index)]));
      return;
    }
    const token = /^Bearer ([a-f0-9]{48})$/.exec(req.headers.authorization || '')?.[1];
    const recap = access.get(token);
    if (!recap || recap.expiresAt <= Date.now()) {
      access.delete(token);
      res.writeHead(404).end();
      return;
    }
    if (pathname === '/api/recap') {
      sendRecap(req, res, recap);
      return;
    }
    const index = /^\/api\/recap\/replays\/(0|[1-9]\d*)$/.exec(pathname)?.[1];
    const file = index === undefined ? null : await recap.clips[Number(index)]?.ready;
    await sendReplay(req, res, file);
  }

  async function share(req, res, id) {
    res.setHeader('Cache-Control', 'private, no-store');
    const key = sessionIdPattern.test(id) && await history.createShare(ownerFor(req), id);
    if (!key) { res.writeHead(404).end(); return; }
    sendJson(req, res, { path: '/r/' + key });
  }

  return {
    beginRound, recordWin, save, addClip, grant, serve, share, hasShare: key => Boolean(history.shared(key)), enableBrowser: history.enableBrowser,
    notePlay: history.notePlay, playedCount: history.playedCount, flush: history.flush,
  };
}

module.exports = { createSessionRecaps };
