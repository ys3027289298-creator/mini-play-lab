
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grow, expStatus, applyExp, convertOverflowXp } from '../src/pet.mjs';

test('五阶封顶：exp 仍为0（兼容旧断言），但 capped=true 且上报溢出经验', () => {
  const g = grow({ stage: 5, exp: 0 }, 9999);
  assert.equal(g.stage, 5);
  assert.equal(g.exp, 0);
  assert.equal(g.capped, true);
  assert.equal(g.ups, 0);
  assert.equal(g.overflow, 9999);
});

test('四阶巨额经验连升一阶到五阶后，剩余全部计为溢出', () => {
  // need(4) = 100*4 = 400
  const g = grow({ stage: 4, exp: 0 }, 10000);
  assert.equal(g.stage, 5);
  assert.equal(g.ups, 1);
  assert.equal(g.capped, true);
  assert.equal(g.exp, 0);
  assert.equal(g.overflow, 9600);
});

test('未封顶时不产生溢出', () => {
  const g = grow({ stage: 1, exp: 0 }, 200);
  assert.equal(g.stage, 2);
  assert.equal(g.capped, false);
  assert.equal(g.overflow, 0);
  assert.equal(g.exp, 100); // 扣掉 need(1)=100 后的结余
});

test('封顶判据 stage>=cap：经验条显示“满”而不是空条', () => {
  const bar = expStatus({ stage: 5, exp: 0 });
  assert.equal(bar.capped, true);
  assert.equal(bar.full, true);
  assert.equal(bar.ratio, 1);
  assert.match(bar.text, /满/);
});

test('六阶（超过上限配置）同样显示满', () => {
  const bar = expStatus({ stage: 6, exp: 0 }, 5);
  assert.equal(bar.full, true);
  assert.equal(bar.ratio, 1);
});

test('未满阶时经验条按 当前/阈值 显示比例', () => {
  const bar = expStatus({ stage: 1, exp: 50 }); // need(1)=100
  assert.equal(bar.capped, false);
  assert.equal(bar.full, false);
  assert.equal(bar.ratio, 0.5);
  assert.equal(bar.current, 50);
  assert.equal(bar.required, 100);
});

test('溢出经验可转换为金币资源', () => {
  assert.deepEqual(convertOverflowXp(9600), { coins: 9600, converted: 9600 });
  assert.equal(convertOverflowXp(1234.9, 1).coins, 1234); // 整数发放
  const r = applyExp({ stage: 5, exp: 0 }, 1234);
  assert.equal(r.capped, true);
  assert.equal(r.overflowXp, 1234);
  assert.equal(r.coinReward, 1234);
  assert.equal(r.pet.stage, 5);
  assert.equal(r.pet.exp, 0);
});

test('applyExp 正常升级：宠物阶数/经验更新，无溢出奖励', () => {
  const r = applyExp({ stage: 1, exp: 0 }, 200);
  assert.equal(r.pet.stage, 2);
  assert.equal(r.pet.exp, 100);
  assert.equal(r.levelUps, 1);
  assert.equal(r.capped, false);
  assert.equal(r.overflowXp, 0);
  assert.equal(r.coinReward, 0);
});
