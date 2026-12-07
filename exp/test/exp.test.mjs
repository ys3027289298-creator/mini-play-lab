
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { need, levelUp, decay, progress } from '../src/exp.mjs';

test('一级所需是基础值', () => {
  assert.equal(need(1), 100);
});
test('高等级需要更多', () => {
  assert.ok(need(5) > need(1));
});
test('连续升级', () => {
  assert.equal(levelUp(1, 0, 500).ups >= 2, true);
});
test('升级后剩余经验正确', () => {
  assert.equal(levelUp(1, 0, 150).exp, 50);
});
test('到顶后经验清零', () => {
  assert.equal(levelUp(99, 0, 9999).exp, 0);
});
test('经验不足不升级', () => {
  assert.equal(levelUp(1, 0, 50).level, 1);
});
test('等级差太大衰减', () => {
  assert.equal(decay(1, 20, 100).decayed, true);
});
test('等级差小不衰减', () => {
  assert.equal(decay(1, 3, 100).decayed, false);
});
test('衰减后经验变少', () => {
  assert.ok(decay(1, 20, 100).exp < 100);
});
test('进度在零到一之间', () => {
  const r = progress(1, 50).ratio;
  assert.ok(r >= 0 && r <= 1);
});
