
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feed, hunger, grow, need, yieldOf } from '../src/pet.mjs';

test('喂养提升饱食', () => {
  assert.equal(feed({ hunger: 50 }, { nutrition: 10 }, 0).hunger, 60);
});
test('饱食不超过上限', () => {
  assert.equal(feed({ hunger: 95 }, { nutrition: 10 }, 0).hunger, 100);
});
test('喂养记录时间', () => {
  assert.equal(feed({ hunger: 0 }, {}, 123).fedAt, 123);
});
test('随时间下降', () => {
  assert.ok(hunger({ hunger: 100, fedAt: 0 }, 3600000 * 2).value < 100);
});
test('不为负', () => {
  assert.equal(hunger({ hunger: 5, fedAt: 0 }, 3600000 * 100).value, 0);
});
test('升级所需随阶数增', () => {
  assert.ok(need(2) > need(1));
});
test('经验够升阶', () => {
  assert.equal(grow({ stage: 1, exp: 0 }, 200).stage, 2);
});
test('经验不够不升', () => {
  assert.equal(grow({ stage: 1, exp: 0 }, 50).stage, 1);
});
test('到顶经验清零', () => {
  assert.equal(grow({ stage: 5, exp: 0 }, 9999).exp, 0);
});
test('饥饿为零不产出', () => {
  assert.equal(yieldOf({ hunger: 0 }).value, 0);
});
test('阶数高产出多', () => {
  assert.ok(yieldOf({ hunger: 100, stage: 3 }).value > yieldOf({ hunger: 100, stage: 1 }).value);
});
