'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createProfiles, survivalAverage } = require('../game/profiles');

test('old points are reset while saved names and browser identities survive', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'normal-zone-profiles-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'scores.json');
  const id = 'a'.repeat(32);
  await writeFile(file, JSON.stringify({ [id]: { name: '  Luíz  🎮 ', score: 215 } }));
  const profiles = createProfiles(file);
  const player = profiles.open(id);
  assert.deepEqual(player, { id, name: 'Luíz', survivalRounds: [], fullCaps: false });
  await profiles.flush();
  assert.equal(JSON.parse(await readFile(file, 'utf8'))[id].score, undefined);
  assert.deepEqual(createProfiles(file).open(id), player);
});

test('survival is personal, uses half credit for ties, and unlocks at 50% over ten rounds', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'normal-zone-profiles-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'profiles.json');
  const profiles = createProfiles(file);
  const seats = [1, 2, 3, 4].map(id => ({
    id, team: id < 3 ? 1 : 2, profile: profiles.open(String(id).repeat(32)),
  }));
  const finish = id => ({ at: [1, Infinity, 1, 3][id - 1] });
  for (let i = 0; i < 9; i++) profiles.recordRound(seats, finish);
  assert.equal(survivalAverage(seats[0].profile), null);
  profiles.recordRound(seats, finish);
  assert.deepEqual(seats.map(({ profile }) => survivalAverage(profile)), [25, 100, 25, 50]);
  assert.deepEqual(seats.map(({ profile }) => profile.fullCaps), [false, true, false, true]);

  for (let i = 0; i < 10; i++) profiles.recordRound(seats, id => ({ at: id < 3 ? 1 : 2, forfeited: id === 1 }));
  assert.deepEqual(seats.map(({ profile }) => survivalAverage(profile)), [25, 0, 100, 100]);
  assert.equal(seats[1].profile.fullCaps, true);
  await profiles.flush();
  assert.deepEqual(createProfiles(file).open(seats[1].profile.id), seats[1].profile);
});

test('an unnamed profile keeps its archived identity when it chooses a name', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'normal-zone-profiles-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'profiles.json');
  const id = 'd'.repeat(32);
  await writeFile(file, JSON.stringify({ [id]: { name: '', survivalRounds: [90], fullCaps: false } }));
  const profiles = createProfiles(file);
  const used = ['zaha', 'gehry', 'rem', 'aalto', 'mies', 'kahn', 'eames', 'gaudi',
    'lina', 'siza', 'scarpa', 'breuer', 'kengo', 'kazuyo', 'sou', 'shigeru', 'wright', 'niemeyer', 'corbu'];
  const profile = profiles.open(id, '', used);
  assert.deepEqual(profile, { id, name: 'tadao', survivalRounds: [90], fullCaps: false });
  assert.equal(profiles.renamePlayer(profile, '  '), false);
  await profiles.flush();
  const restarted = createProfiles(file);
  assert.deepEqual(restarted.open(id, '', ['tadao']), profile);
  assert.equal(restarted.renamePlayer(restarted.open(id), 'Hieloco'), true);
  assert.equal(restarted.open(id).name, 'Hieloco');
  await restarted.flush();
});
