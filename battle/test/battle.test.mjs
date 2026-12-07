
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { damage, apply, order, over } from '../src/battle.mjs';

test('伤害为基础差', () => {
  assert.equal(damage(100, 30).value, 70);
});
test('暴击乘倍率', () => {
  assert.equal(damage(100, 30, { crit: true }).value, 105);
});
test('最小伤害为一', () => {
  assert.equal(damage(10, 999).value, 1);
});
test('血量扣减', () => {
  assert.equal(apply(100, 30).hp, 70);
});
test('血量不为负', () => {
  assert.equal(apply(10, 30).hp, 0);
});
test('溢出伤害被算出', () => {
  assert.equal(apply(10, 30).overkill, 20);
});
test('按速度排序', () => {
  const r = order([{ id: 'a', speed: 1 }, { id: 'b', speed: 9 }]);
  assert.equal(r[0].id, 'b');
});
test('速度相同按编号', () => {
  const r = order([{ id: 'b', speed: 5 }, { id: 'a', speed: 5 }]);
  assert.equal(r[0].id, 'a');
});
test('只剩一方时结束', () => {
  assert.equal(over([{ hp: 1, side: 'x' }, { hp: 0, side: 'y' }]).over, true);
});
test('两方都在继续', () => {
  assert.equal(over([{ hp: 1, side: 'x' }, { hp: 1, side: 'y' }]).over, false);
});
