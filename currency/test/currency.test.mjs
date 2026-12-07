
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transfer, exchange, duplicate, safe } from '../src/currency.mjs';

test('余额足够可转', () => {
  assert.equal(transfer({ a: 10, b: 0 }, 'a', 'b', 5).ok, true);
});
test('转账后两边都变', () => {
  const r = transfer({ a: 10, b: 0 }, 'a', 'b', 5);
  assert.equal(r.wallet.a, 5);
  assert.equal(r.wallet.b, 5);
});
test('余额不足被拒', () => {
  assert.equal(transfer({ a: 1 }, 'a', 'b', 5).reason, 'not_enough');
});
test('金额非正被拒', () => {
  assert.equal(transfer({ a: 10 }, 'a', 'b', 0).reason, 'bad_amount');
});
test('兑换按整数出', () => {
  assert.equal(exchange(100, 0.5).out, 50);
});
test('兑换不产生小数', () => {
  assert.equal(Number.isInteger(exchange(33, 0.5).out), true);
});
test('重复流水被识别', () => {
  assert.equal(duplicate([{ id: 'x' }], 'x').duplicate, true);
});
test('新流水不算重复', () => {
  assert.equal(duplicate([], 'x').duplicate, false);
});
test('负余额被指出', () => {
  assert.deepEqual(safe({ a: -1 }).bad, ['a']);
});
test('正常余额通过', () => {
  assert.equal(safe({ a: 0 }).ok, true);
});
