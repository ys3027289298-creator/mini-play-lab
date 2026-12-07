
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draw, pity, duplicate, valid } from '../src/gacha.mjs';

const pools = [{ rarity: 'ssr', weight: 0.01 }, { rarity: 'sr', weight: 0.09 }, { rarity: 'r', weight: 0.9 }];
test('按权重大类判定', () => {
  assert.equal(draw({}, pools, () => 0.005).rarity, 'ssr');
});
test('落在中间段', () => {
  assert.equal(draw({}, pools, () => 0.05).rarity, 'sr');
});
test('落在末段', () => {
  assert.equal(draw({}, pools, () => 0.5).rarity, 'r');
});
test('没出稀有保底计数累加', () => {
  assert.equal(pity({ pity: 0 }, 'common').pity, 1);
});
test('出了稀有保底清零', () => {
  assert.equal(pity({ pity: 50 }, 'rare').pity, 0);
});
test('达到阈值必出', () => {
  assert.equal(pity({ pity: 89 }, 'common', { threshold: 90 }).forced, true);
});
test('未到阈值不强制', () => {
  assert.equal(pity({ pity: 10 }, 'common', { threshold: 90 }).forced, false);
});
test('重复转碎片', () => {
  assert.equal(duplicate(['ssr'], 'ssr').convert, true);
});
test('新角色不转化', () => {
  assert.equal(duplicate(['sr'], 'ssr').convert, false);
});
test('权重和为一才合法', () => {
  assert.equal(valid(pools).ok, true);
});
test('权重和不为一无', () => {
  assert.equal(valid([{ weight: 0.5 }]).ok, false);
});
