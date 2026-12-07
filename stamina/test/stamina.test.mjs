
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cap, recover, spend, overflowed } from '../src/stamina.mjs';

test('等级高上限高', () => {
  assert.equal(cap(1), 110);
});
test('零级是基础上限', () => {
  assert.equal(cap(0), 100);
});
test('按分钟恢复', () => {
  assert.equal(recover(0, 100, 0, 600000).gain, 10);
});
test('恢复不超过上限', () => {
  assert.equal(recover(95, 100, 0, 600000).value, 100);
});
test('满时标记溢出', () => {
  assert.equal(recover(95, 100, 0, 600000).capped, true);
});
test('不足一分钟不恢复', () => {
  assert.equal(recover(0, 100, 0, 59000).gain, 0);
});
test('够就扣', () => {
  assert.equal(spend(100, 30, 100).value, 70);
});
test('不够给等待时间', () => {
  assert.equal(spend(10, 30, 100).waitMs, 1200000);
});
test('不够给差额', () => {
  assert.equal(spend(10, 30, 100).short, 20);
});
test('满的状态是空闲', () => {
  assert.equal(overflowed(100, 100).idle, true);
});
test('未满不空闲', () => {
  assert.equal(overflowed(50, 100).idle, false);
});
