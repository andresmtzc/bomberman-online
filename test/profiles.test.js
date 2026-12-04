'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createProfiles } = require('../game/profiles');

test('names and team scores survive an on-disk reload and draws leave them alone', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'normal-zone-profiles-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'scores.json');
  const profiles = createProfiles(file);
  const id = 'a'.repeat(32);
  const other = 'b'.repeat(32);
  const losing = 'c'.repeat(32);
  const player = profiles.open(id, '  Luíz  🎮 ');
  const ally = profiles.open(other);
  const opponent = profiles.open(losing);
  const seats = [{ id: 1, team: 2, profile: player }, { id: 2, team: 2, profile: ally }, { id: 3, team: 1, profile: opponent }];
  profiles.award(seats, { result: 'winner', teamMode: true, winnerTeam: 2 });
  profiles.award(seats, { result: 'draw', teamMode: true });
  await profiles.flush();
  const restarted = createProfiles(file);
  assert.deepEqual(restarted.open(id), {id, name:'Luíz', score:10});
  assert.equal(restarted.open(other).score, 10);
  assert.equal(restarted.open(losing).score, -5);
});
