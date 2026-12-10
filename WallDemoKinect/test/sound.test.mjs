// sound.js's note parser (the rest needs Web Audio, so it is tried in the browser): npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.location = { search: '' };   // config.js reads URL parameters
const { parseNotes } = await import('../src/sound.js');

test('notes become frequencies, anything invalid makes the whole list invalid', () => {
  const [a4, d2, fs3, bb3, raw] = parseNotes('A4 D2 F#3 Bb3 110');
  assert.equal(a4, 440);
  assert.ok(Math.abs(d2 - 73.42) < 0.01);
  assert.ok(Math.abs(fs3 - 185.0) < 0.01);
  assert.ok(Math.abs(bb3 - 233.08) < 0.01);
  assert.equal(raw, 110);
  assert.equal(parseNotes('A4 H4'), null);
  assert.equal(parseNotes('A4 10'), null);   // below 20 Hz
  assert.equal(parseNotes(''), null);
});
