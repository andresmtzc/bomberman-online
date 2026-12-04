'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { assignedOrigin, lanAddress } = require('../scripts/share');

test('direct Wi-Fi sharing picks the private physical interface', () => {
  const ipv4 = address => [{ family: 'IPv4', address, internal: false }];
  assert.equal(lanAddress({utun0: ipv4('10.0.0.1'), en0: ipv4('192.168.1.8')}), '192.168.1.8');
  assert.equal(lanAddress({en0: ipv4('203.0.113.5')}), null);
});

test('only standalone assigned HTTPS forwarding domains are accepted', () => {
  assert.equal(assignedOrigin('https://example-123.free.pinggy.net'), 'https://example-123.free.pinggy.net');
  assert.equal(assignedOrigin(' https://another-42.run.pinggy-free.link/ '), 'https://another-42.run.pinggy-free.link');
  for (const line of ['https://dashboard.pinggy.io', 'Upgrade at https://x.free.pinggy.net',
    'https://x.free.pinggy.net.evil.example', 'http://x.free.pinggy.net', 'https://x.free.pinggy.net/account']) {
    assert.equal(assignedOrigin(line), null);
  }
});

test('temporary playtest shares its own loopback game, then removes tunnel, server and key on Ctrl+C', async t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'normal-zone-share-test-'));
  const fake = path.join(dir, 'ssh');
  // This stand-in examines the invocation without connecting to a provider.
  fs.writeFileSync(fake, '#!' + process.execPath + '\n' +
    "const args = process.argv.slice(2), fs = require('node:fs');\n" +
    "const origin = 'https://playtest-01.free.pinggy.net';\n" +
    "fs.writeFileSync(__filename + '.meta', JSON.stringify({pid:process.pid,args,agent:process.env.SSH_AUTH_SOCK}));\n" +
    "console.log('Upgrade at https://dashboard.pinggy.io'); console.log(origin);\n" +
    "console.log('https://secondary.run.pinggy-free.link'); setInterval(()=>{}, 10000);\n", { mode: 0o700 });
  const script = require.resolve('../scripts/share');
  const child = spawn(process.execPath, ['-e', 'require(process.argv[1]).share({ssh:process.argv[2]}).catch(e=>{console.error(e);process.exitCode=1})', script, fake],
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, TMPDIR: dir, SSH_AUTH_SOCK: '/unused-test-agent' } });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exited;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const lines = [];
  const output = createInterface({ input: child.stdout });
  const invite = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Share helper did not produce links')), 5000);
    output.on('line', line => {
      lines.push(line);
      if (line.startsWith('Invite friends')) {
        clearTimeout(timeout);
        resolve(new URL(line.trim().split(/\s+/).at(-1)));
      }
    });
  });
  const local = new URL(lines[0].trim().split(/\s+/).at(-1));
  assert.equal(local.hostname, '127.0.0.1');
  assert.match(local.search, /^\?g=[0-9a-f]{32}$/);
  assert.equal(local.search, invite.search);
  assert.equal(invite.origin, 'https://playtest-01.free.pinggy.net');
  const config = await fetch(local.origin + '/client-config.json').then(response => response.json());
  assert.equal(config.inviteOrigin, invite.origin);
  const { args, pid, agent } = JSON.parse(fs.readFileSync(fake + '.meta'));
  const identity = args[args.indexOf('-i') + 1];
  assert.equal(agent, undefined);
  assert.ok(fs.existsSync(identity));
  assert.ok(args.includes('0:127.0.0.1:' + local.port));
  assert.ok(args.includes('IdentityAgent=none') && args.includes('IdentitiesOnly=yes'));
  child.kill('SIGINT');
  assert.deepEqual(await exited, [0, null]);
  assert.equal(lines.length, 2);
  assert.equal(fs.existsSync(identity), false);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  await assert.rejects(fetch(local.origin + '/health'));
});
