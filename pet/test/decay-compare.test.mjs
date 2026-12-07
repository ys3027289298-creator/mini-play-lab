
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareDeductionModes,
  canonicalSchedule,
  groundTruth,
  simulateHourly,
  simulateDaily,
} from '../src/decay-compare.mjs';

test('标准周计划基准：14 个喂养窗口、总产出 1162、最低饱食 30', () => {
  const sched = canonicalSchedule({ days: 7 });
  assert.equal(sched.feedHours.length, 14); // 每天两次，含起点
  const truth = groundTruth(sched);
  assert.equal(truth.totalYield, 1162);
  assert.equal(truth.segmentCount, 14);
  assert.equal(truth.minHunger, 30);
});

test('按小时扣在正确速率下精度高（取整合计与基准一致，边界零偏差）', () => {
  const sched = canonicalSchedule();
  const hourly = simulateHourly(sched);
  assert.equal(hourly.maxBoundaryError, 0);
  assert.equal(hourly.minHunger, 30);
  assert.equal(hourly.totalYield, 1162);
  // 端点采样的未取整偏差存在且有界（< 4%）
  assert.ok(Math.abs(hourly.totalRaw - 1162) / 1162 < 0.04);
  assert.ok(hourly.maxBlockRepError <= 2.5 + 1e-9);
});

test('按天扣整包120：产出归零、违反保底，误差100%', () => {
  const sched = canonicalSchedule();
  const daily = simulateDaily(sched, undefined, { lump: 120, phase: 'at-start-feed' });
  assert.equal(daily.totalYield, 0);
  assert.equal(daily.minHunger, 0);
  assert.equal(daily.floorViolated, true);
  const midnight = simulateDaily(sched, undefined, { lump: 120, phase: 'midnight' });
  assert.equal(midnight.totalYield, 0);
  assert.equal(midnight.floorViolated, true);
});

test('按天扣即使把整包校准到70，单日单值结算仍丢失日内轨迹，误差约57%', () => {
  const sched = canonicalSchedule();
  const calib = simulateDaily(sched, undefined, { lump: 70, phase: 'at-start-feed' });
  assert.equal(calib.minHunger, 30); // 谷值碰巧等于保底
  assert.equal(calib.totalYield, 504); // 7 天 × 72
  assert.ok(Math.abs(calib.totalYield - 1162) / 1162 > 0.5);
});

test('汇总对比：精度排序与计算量倍数符合预期', () => {
  const r = compareDeductionModes({ days: 7, pets: 1000, horizonDays: 30 });
  assert.equal(r.truth.totalYield, 1162);
  assert.equal(r.hourly.accuracy.absError, 0);
  assert.equal(r.dailyLump.accuracy.relErrorPct, 100);
  // 计算量：小时扣 720 次/宠/30天，天扣 30 次（24 倍差距）
  assert.equal(r.hourly.ticksPerPet30d, 720);
  assert.equal(r.dailyLump.ticksPerPet30d, 30);
  assert.equal(r.hourly.opsForPets30d.decayTicks, 720000);
  assert.equal(r.dailyLump.opsForPets30d.decayTicks, 30000);
  // 喂养窗口分段：60 条流水/宠/30天且结果精确
  assert.equal(r.eventSegment.segmentsPerPet30d, 60);
  assert.equal(r.eventSegment.opsForPets30d.settlementRows, 60000);
  assert.equal(r.eventSegment.totalYield, 1162);
});

test('canonicalSchedule 单日形状：[0,14] 喂养点，端点24', () => {
  const s = canonicalSchedule({ days: 1 });
  assert.deepEqual(s.feedHours, [0, 14]);
  assert.equal(s.endHour, 24);
});
