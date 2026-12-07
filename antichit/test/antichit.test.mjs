
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suspicion, verdict, ban, review } from '../src/antichit.mjs';

test('无信号分为零', () => {
  assert.equal(suspicion({}).score, 0);
});
test('速度异常贡献最大', () => {
  assert.ok(suspicion({ speed: 1 }).score > suspicion({ device: 1 }).score);
});
test('分数不超过一', () => {
  // 权重相加在浮点里是 0.9999999999999999，要用近似比较
  assert.ok(Math.abs(suspicion({ speed: 1, accuracy: 1, pattern: 1, device: 1 }).score - 1) < 1e-9);
});
test('高分判封禁', () => {
  assert.equal(verdict(0.9).action, 'ban');
});
test('中分判观察', () => {
  assert.equal(verdict(0.7).action, 'watch');
});
test('低分不处理', () => {
  assert.equal(verdict(0.1).action, 'none');
});
test('封禁有期限', () => {
  assert.equal(ban({ id: 1 }, 'x', { days: 7 }).until, 7 * 86400000);
});
test('零天为永久', () => {
  assert.equal(ban({ id: 1 }, 'x', { days: 0 }).permanent, true);
});
test('申诉未满可受理', () => {
  assert.equal(review([]).canAccept, true);
});
test('申诉积压暂停受理', () => {
  const many = Array.from({ length: 20 }, () => ({ status: 'open' }));
  assert.equal(review(many, { maxOpen: 20 }).canAccept, false);
});
