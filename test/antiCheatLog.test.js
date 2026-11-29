const test = require('node:test');
const assert = require('node:assert/strict');
const { antiCheatMessage } = require('../src/antiCheatLog');

test('formats a reach report and strips markdown/mentions', () => {
  const m = antiCheatMessage({ check: 'Reach', player: 'Bad_*Guy*', detail: 'hit @everyone from 5.1 blocks' });
  assert.equal(m, '🚨 **Anti-cheat: Reach** — **BadGuy** hit everyone from 5.1 blocks');
});
test('formats a test message', () => {
  assert.match(antiCheatMessage({ kind: 'test', player: 'Kind' }), /Anti-cheat test.*Kind/);
});
test('rejects missing player', () => {
  assert.throws(() => antiCheatMessage({ check: 'Reach' }));
});
const { handbookStrikes } = require('../src/antiCheatLog');
test('handbook strike ranges', () => {
  assert.deepEqual(handbookStrikes('Possible X-ray'), { label: 'X-ray', min: 8, max: 11, suggested: 8 });
  for (const c of ['Reach', 'Fly', 'Speed', 'Cheat client/mod']) assert.equal(handbookStrikes(c).max, 12);
});
