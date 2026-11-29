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
