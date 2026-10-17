const test = require('node:test');
const assert = require('node:assert');
const { summarizeLog, searchText, sourceLabel, targetsOf } = require('../log-format');

const grouped = {
  type: 'Vibrate', intensity: null, duration: 1000, source: 'openshock-voice-trigger:good girl',
  targets: [
    { shockerId: 'a', shockerName: 'A', intensity: 20, ok: true },
    { shockerId: 'b', shockerName: 'B', intensity: 20, ok: true },
    { shockerId: 'c', shockerName: 'C', intensity: 20, ok: false, error: 'timeout' }
  ]
};

test('grouped summary', () => {
  assert.strictEqual(summarizeLog(grouped), 'Vibrate 20% 1s → 3 shockers (A, B, C) [1 failed] · Voice "good girl"');
});

test('legacy single entry', () => {
  const log = { type: 'Shock', shockerId: 'x', shockerName: 'Leg', intensity: 35, duration: 300, source: 'openshock-controller.trigger' };
  assert.strictEqual(summarizeLog(log), 'Shock 35% 0.3s → Leg · Manual');
  assert.strictEqual(targetsOf(log).length, 1);
});

test('mixed intensities and truncation', () => {
  const log = { type: 'Shock', duration: 500, source: 'pishock-league', targets: [1, 2, 3, 4, 5].map((i) => ({ shockerName: `S${i}`, intensity: i * 10 })) };
  assert.strictEqual(summarizeLog(log), 'Shock 10–50% 0.5s → 5 shockers (S1, S2, S3, S4, +1) · League');
});

test('search covers target names and failures', () => {
  const t = searchText(grouped);
  assert.ok(t.includes(' b ') || t.includes('b'));
  assert.ok(t.includes('failed timeout'));
  assert.strictEqual(sourceLabel('openshock-controller.emergencyStop'), 'Emergency stop');
});
