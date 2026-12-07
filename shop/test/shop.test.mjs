
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canBuy, nextRefresh, price, take } from '../src/shop.mjs';

test('有库存可买', () => {
  assert.equal(canBuy({ stock: 1 }, 0).ok, true);
});
test('无库存被拒', () => {
  assert.equal(canBuy({ stock: 0 }, 0).reason, 'no_stock');
});
test('超过限购被拒', () => {
  assert.equal(canBuy({}, 1, { limit: 1 }).reason, 'over_limit');
});
test('剩余可买数', () => {
  assert.equal(canBuy({}, 1, { limit: 3 }).left, 2);
});
test('刷新在次日零点', () => {
  assert.ok(nextRefresh(0).at > 0);
});
test('无折扣原价', () => {
  assert.equal(price(100, 0).value, 100);
});
test('折扣价向上取整', () => {
  assert.equal(price(100, 0.15).value, 85);
});
test('库存够可扣', () => {
  assert.equal(take(5, 2).stock, 3);
});
test('库存不够拒绝', () => {
  assert.equal(take(1, 2).reason, 'not_enough');
});
