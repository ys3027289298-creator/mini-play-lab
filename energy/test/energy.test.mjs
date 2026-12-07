
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regen, apply, spend, timerRunning } from '../src/energy.mjs';

test('五分钟恢复一点', () => {
  assert.equal(regen(0, 300000).gained, 1);
});
test('不足一个周期不恢复', () => {
  assert.equal(regen(0, 1000).gained, 0);
});
test('恢复时间点前移', () => {
  assert.equal(regen(0, 600000).at, 600000);
});
test('恢复不超过上限', () => {
  assert.equal(apply(99, 5, { max: 100 }).value, 100);
});
test('溢出量被算出', () => {
  assert.equal(apply(99, 5, { max: 100 }).overflow, 4);
});
test('体力够可消耗', () => {
  assert.equal(spend(10, 5).ok, true);
});
test('体力不够拒绝', () => {
  assert.equal(spend(3, 5).reason, 'not_enough');
});
test('消耗后余量', () => {
  assert.equal(spend(10, 5).value, 5);
});
test('满体力时计时器停', () => {
  assert.equal(timerRunning(100).running, false);
});
test('未满时计时器走', () => {
  assert.equal(timerRunning(50).running, true);
});
