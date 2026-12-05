'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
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
  assert.equal(restarted.open(losing).score, 0);
});

test('saved negative scores recover to zero and losses stop at zero', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'normal-zone-profiles-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'scores.json');
  const ids = ['a', 'b', 'c'].map(letter => letter.repeat(32));
  await writeFile(file, JSON.stringify({
    [ids[0]]: { name: 'tadao', score: -15 },
    [ids[1]]: { name: 'zaha', score: 3 },
    [ids[2]]: { name: 'gehry', score: 12 },
  }));
  const profiles = createProfiles(file);
  const seats = ids.map((id, index) => ({ id: index + 1, profile: profiles.open(id) }));
  assert.equal(seats[0].profile.score, 0);
  profiles.award(seats, { result: 'winner', winner: 1 });
  assert.deepEqual(seats.map(seat => seat.profile.score), [10, 0, 7]);
  await profiles.flush();
  const restarted = createProfiles(file);
  assert.deepEqual(ids.map(id => restarted.open(id).score), [10, 0, 7]);
});

test('an unnamed profile gets a name without losing its score', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'normal-zone-profiles-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'scores.json');
  const id = 'd'.repeat(32);
  await writeFile(file, JSON.stringify({ [id]: { name: '', score: 215 } }));
  const profiles = createProfiles(file);
  const used = ['zaha', 'gehry', 'rem', 'aalto', 'mies', 'kahn', 'eames', 'gaudi',
    'lina', 'siza', 'scarpa', 'breuer', 'kengo', 'kazuyo', 'sou', 'shigeru', 'wright', 'niemeyer', 'corbu'];
  const profile = profiles.open(id, '', used);
  assert.deepEqual(profile, { id, name: 'tadao', score: 215 });
  assert.equal(profiles.renamePlayer(profile, '  '), false);
  await profiles.flush();
  const restarted = createProfiles(file);
  assert.deepEqual(restarted.open(id, '', ['tadao']), profile);
  assert.equal(restarted.renamePlayer(restarted.open(id), 'Mira'), true);
  assert.equal(restarted.open(id).name, 'Mira');
  await restarted.flush();
});
