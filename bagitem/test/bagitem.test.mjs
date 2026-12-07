
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { add, remove, tidy } from '../src/bagitem.mjs';

test('空格子放入', () => {
  assert.equal(add([], { id: 'a', count: 1 }).bag.length, 1);
});
test('同类堆叠', () => {
  const r = add([{ id: 'a', count: 1 }], { id: 'a', count: 1 });
  assert.equal(r.bag[0].count, 2);
});
test('超过堆叠上限另起一格', () => {
  const r = add([{ id: 'a', count: 99 }], { id: 'a', count: 1 }, { stack: 99 });
  assert.equal(r.bag.length, 2);
});
test('背包满时拒绝', () => {
  const r = add([{ id: 'a', count: 1 }], { id: 'b', count: 1 }, { capacity: 1, stack: 99 });
  assert.equal(r.reason, 'full');
});
test('数量足够可移除', () => {
  assert.equal(remove([{ id: 'a', count: 5 }], 'a', 3).ok, true);
});
test('数量不足整笔拒绝', () => {
  assert.equal(remove([{ id: 'a', count: 1 }], 'a', 3).reason, 'not_enough');
});
test('移除后空位被清掉', () => {
  assert.equal(remove([{ id: 'a', count: 3 }], 'a', 3).bag.length, 0);
});
test('整理合并同类', () => {
  const r = tidy([{ id: 'a', count: 1 }, { id: 'a', count: 2 }]);
  assert.equal(r.slots.length, 1);
});
test('整理统计空位', () => {
  assert.equal(tidy([{ id: 'a', count: 1 }], { capacity: 5 }).empty, 4);
});
