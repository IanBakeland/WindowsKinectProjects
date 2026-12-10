// Checks the wind / gather logic of src/people.js without a GPU or a Kinect (part of npm test)
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.location = { search: '' };   // config.js reads URL parameters
const { CFG } = await import('../src/config.js');
const { createPeople } = await import('../src/people.js');

// Feeds one person for `seconds` at 30 Kinect frames per second, x(t) in metres across the room.
function run(people, from, seconds, x, slot = 0) {
  for (let t = from; t < from + seconds; t += 1 / 30) people.update(1 / 30, [{ slot, t, x: x(t), z: 2.5 }], 6);
  return from + seconds;
}

test('walking past makes wind in the walking direction, no gather', () => {
  const people = createPeople(CFG), s = people.slots[0];
  run(people, 0, 2, t => -2 + 1.2 * t);
  assert.ok(s.wind > 0.9, `wind ${s.wind}`);
  assert.equal(s.gather, 0);
  assert.ok(s.vx > 0, 'wind points the way the person walks');
});

test('standing still gathers, walking on dissolves it', () => {
  const people = createPeople(CFG), s = people.slots[0];
  let t = run(people, 0, CFG.people.stillDelay / 2, tt => 0.3 + 0.006 * Math.sin(tt * 37));   // ~1 cm Kinect jitter = standing
  assert.equal(s.gather, 0, 'not yet: stillDelay');
  t = run(people, t, CFG.people.stillDelay + CFG.people.attack, () => 0.3);
  assert.equal(s.gather, 1);
  assert.ok(s.wind < 0.05, `wind ${s.wind}`);
  run(people, t, CFG.people.release + 0.5, tt => 0.3 + 1.2 * (tt - t));
  assert.equal(s.gather, 0);
});

test('a person who leaves fades out; a new one appears where they are', () => {
  const people = createPeople(CFG), s = people.slots[0];
  run(people, 0, 4, () => 1);
  for (let i = 0; i < 30 * (CFG.people.release + 0.5); i++) people.update(1 / 30, [], 6);
  assert.equal(s.seen, false);
  assert.equal(s.gather, 0);
  people.update(1 / 30, [{ slot: 0, t: 100, x: -1, z: 2 }], 6);
  assert.equal(s.x, -1 * 6 / CFG.kinect.width, 'no slide across the wall from the old position');
});

test('nobody there: the ambient visitor gathers a material now and then, and leaves when someone comes', async () => {
  const { AMBIENT_SLOT } = await import('../src/config.js');
  const a = CFG.people.ambient, people = createPeople(CFG, () => 0.75), s = people.slots[AMBIENT_SLOT];
  const idle = seconds => { for (let i = 0; i < 30 * seconds; i++) people.update(1 / 30, [], 6); };
  idle(a.gap - 0.5);
  assert.equal(s.seen, false, 'not before the gap');
  idle(1 + CFG.people.stillDelay + CFG.people.attack);
  assert.equal(s.gather, 1, 'stands still, so it gathers');
  assert.equal(s.wind, 0);
  assert.ok(Math.abs(s.x - 0.25 * a.spread * 6) < 1e-9, `at the random spot, on the wall: ${s.x}`);
  run(people, 0, CFG.people.release + 0.5, () => 1);
  assert.equal(s.seen, false, 'a real person sends it away');
  assert.equal(s.gather, 0);
});
