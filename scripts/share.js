'use strict';

const { randomBytes } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { networkInterfaces, tmpdir } = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { stripVTControlCharacters } = require('node:util');
const { makeServer } = require('../server');

function assignedOrigin(line) {
  // Pinggy emits each forwarding URL on its own line alongside unrelated links.
  const value = stripVTControlCharacters(line).trim();
  return /^https:\/\/[a-z0-9][a-z0-9-]*\.(?:free\.pinggy\.net|run\.pinggy-free\.link)\/?$/i.test(value)
    ? new URL(value).origin : null;
}

function lanAddress(interfaces = networkInterfaces()) {
  for (const [name, entries] of Object.entries(interfaces)) {
    if (!/^(en\d+|eth\d+|wl\w+|Wi-Fi|Ethernet)$/i.test(name)) continue;
    const address = entries?.find(entry => entry.family === 'IPv4' && !entry.internal &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address));
    if (address) return address.address;
  }
  return null;
}

async function share({ ssh = '/usr/bin/ssh', lan = false } = {}) {
  const host = (lan && lanAddress()) || '127.0.0.1';
  const server = makeServer({ publicOrigin: null });
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  const dir = mkdtempSync(path.join(tmpdir(), 'normal-zone-playtest-'));
  const identity = path.join(dir, 'playtest');
  let child, timer, origin, stop;
  const stopped = new Promise(resolve => { stop = resolve; });
  const interrupt = () => stop();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'normal-zone-playtest', '-f', identity], { stdio: 'ignore' });
    server.listen(0, host);
    await once(server, 'listening');
    const port = server.address().port;
    const options = [
      'IdentityAgent=none', 'IdentitiesOnly=yes', 'ForwardAgent=no', 'PreferredAuthentications=publickey',
      'StrictHostKeyChecking=accept-new', 'UserKnownHostsFile=' + path.join(dir, 'known_hosts'),
      'GlobalKnownHostsFile=/dev/null', 'BatchMode=yes', 'ConnectTimeout=12',
      'ExitOnForwardFailure=yes', 'ServerAliveInterval=20', 'ServerAliveCountMax=3'
    ];
    child = spawn(ssh, ['-T', '-F', '/dev/null', '-p', '443', '-i', identity,
      ...options.flatMap(option => ['-o', option]), '-R', '0:' + host + ':' + port, 'game@free.pinggy.io'],
    { env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.once('error', () => stop('Could not start SSH.'));
    child.once('close', () => stop(origin ? null : 'The forwarding service closed before issuing a game link.'));
    timer = setTimeout(() => stop('Timed out waiting for a public game link.'), 30_000);
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream, crlfDelay: Infinity }).on('line', line => {
        if (origin) return;
        origin = assignedOrigin(line);
        if (!origin) return;
        server.setPublicOrigin(origin);
        const invite = '/?g=' + randomBytes(16).toString('hex');
        const localLabel = host === '127.0.0.1' ? 'Play on this Mac   ' : 'Mac or same Wi-Fi  ';
        console.log(localLabel + 'http://' + host + ':' + port + invite);
        console.log('Invite friends     ' + origin + invite);
        clearTimeout(timer);
        timer = setTimeout(interrupt, 60 * 60 * 1000);
      });
    }
    const error = await stopped;
    if (error) throw new Error(error);
  } finally {
    clearTimeout(timer);
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close').catch(() => {});
      child.kill('SIGTERM');
      const force = setTimeout(() => child.kill('SIGKILL'), 1000);
      await closed;
      clearTimeout(force);
    }
    if (server.listening) {
      const closed = new Promise(resolve => server.close(resolve));
      for (const socket of sockets) socket.destroy();
      await closed;
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  share({ lan: process.argv.includes('--lan') }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { assignedOrigin, lanAddress, share };
