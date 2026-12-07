
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progress, unlock, gate, applyAll } from '../src/achievement.mjs';

test('未达标不算完成', () => {
  assert.equal(progress({ target: 10 }, 3).done, false);
});
test('达标算完成', () => {
  assert.equal(progress({ target: 10 }, 10).done, true);
});
test('进度不超过目标', () => {
  assert.equal(progress({ target: 10 }, 99).current, 10);
});
test('首次解锁成功', () => {
  assert.equal(unlock([], 'a').ok, true);
});
test('重复解锁被拒', () => {
  assert.equal(unlock(['a'], 'a').reason, 'already');
});
test('重复解锁不发奖', () => {
  assert.equal(unlock(['a'], 'a').gained, 0);
});
test('前置满足可解锁', () => {
  assert.equal(gate({ requires: ['a'] }, ['a']).ok, true);
});
test('前置缺失被列出', () => {
  assert.deepEqual(gate({ requires: ['a'] }, []).missing, ['a']);
});
test('批量推进多个成就', () => {
  const r = applyAll([{ id: 'x', target: 5, kind: 'kill' }], {}, { kill: 3 });
  assert.equal(r[0].current, 3);
});
