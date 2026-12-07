
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decayRatePerHour,
  rateFromFeedTimes,
  DECAY_PER_HOUR,
  hunger,
  satietyAt,
  HOUR_MS,
} from '../src/pet.mjs';

test('速率由喂养节奏反推：补满100、保底30、最长间隔14h ⇒ 5/小时', () => {
  assert.equal(decayRatePerHour(), 5);
  assert.equal(DECAY_PER_HOUR, 5);
});

test('反推公式可配置：间隔20h ⇒ 3.5/小时', () => {
  assert.equal(decayRatePerHour({ gapHours: 20 }), 3.5);
  assert.equal(decayRatePerHour({ floor: 0, gapHours: 10 }), 10);
});

test('事故速率50：2小时即扣光，远早于14小时喂养空窗', () => {
  const pet = { hunger: 100, fedAt: 0 };
  assert.equal(satietyAt(pet, 2 * HOUR_MS, 50), 0);
  assert.equal(satietyAt(pet, 14 * HOUR_MS, 50), 0);
});

test('修复速率5：14小时空窗结束时饱食恰好落在保底30，全程不低于30', () => {
  const pet = { hunger: 100, fedAt: 0 };
  assert.equal(satietyAt(pet, 14 * HOUR_MS, 5), 30);
  for (let h = 0; h <= 14; h += 1) {
    assert.ok(satietyAt(pet, h * HOUR_MS, 5) >= 30 - 1e-9, `第${h}小时低于保底`);
  }
});

test('一天两喂(08:00→22:00 间隔14h，22:00→次日08:00 间隔10h)的谷值为30/50', () => {
  assert.equal(satietyAt({ hunger: 100, fedAt: 0 }, 14 * HOUR_MS, 5), 30);
  assert.equal(satietyAt({ hunger: 100, fedAt: 14 * HOUR_MS }, 24 * HOUR_MS, 5), 50);
});

test('rateFromFeedTimes 用真实喂养时间戳的最大间隔定速率', () => {
  // 间隔 14h 与 10h，最大 14h → 5
  assert.equal(rateFromFeedTimes([0, 14 * HOUR_MS, 24 * HOUR_MS]), 5);
  // 只有一次间隔 20h 的玩家 → 70/20 = 3.5
  assert.equal(rateFromFeedTimes([0, 20 * HOUR_MS]), 3.5);
  // 乱序输入也能处理
  assert.equal(rateFromFeedTimes([24 * HOUR_MS, 0, 14 * HOUR_MS]), 5);
  // 数据不足回落到运营默认节奏 5
  assert.equal(rateFromFeedTimes([]), 5);
  assert.equal(rateFromFeedTimes([1000]), 5);
  assert.equal(rateFromFeedTimes([NaN, 'x']), 5);
});

test('hunger 展示值取整、钳制非负（旧行为兼容）', () => {
  assert.equal(hunger({ hunger: 100, fedAt: 0 }, 2 * HOUR_MS).value, 90);
  assert.equal(hunger({ hunger: 5, fedAt: 0 }, 100 * HOUR_MS).value, 0);
});

test('速率为0（关闭衰减）时饱食保持', () => {
  assert.equal(satietyAt({ hunger: 80, fedAt: 0 }, 100 * HOUR_MS, 0), 80);
});
