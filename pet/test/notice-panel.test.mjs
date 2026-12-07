
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hungerNotice, panelNotice, buildPanel, HOUR_MS } from '../src/pet.mjs';

test('饱食度正常（>0）时没有提示', () => {
  assert.equal(hungerNotice(100), null);
  assert.equal(hungerNotice(30), null);
  assert.equal(hungerNotice(0.5), null);
});

test('饱食度为0：提示包含原因（含数值与公式）和恢复方式（喂养）', () => {
  const n = hungerNotice(0);
  assert.ok(n);
  assert.equal(n.code, 'PET_HUNGER_ZERO');
  assert.equal(n.level, 'error');
  assert.match(n.title, /产出已停止/);
  assert.match(n.reason, /饱食度为 0/);
  assert.match(n.reason, /基础值 × 阶数 × 饱食度 ÷ 100/);
  assert.match(n.recovery, /喂养/);
  assert.equal(n.action, 'feed');
});

test('连续轨迹触底（原始值为负被钳）时原因展示为0', () => {
  const n = hungerNotice(-0.2);
  assert.ok(n);
  assert.match(n.reason, /饱食度为 0/);
});

test('panelNotice 从时间状态判断：100小时未喂、速率5 → 归零提示', () => {
  const n = panelNotice({ hunger: 0, fedAt: 0 }, 100 * HOUR_MS);
  assert.ok(n);
  assert.equal(n.code, 'PET_HUNGER_ZERO');
});

test('面板DTO：饥饿归零时 producing=false、产出0、带提示', () => {
  const panel = buildPanel({ id: 'p1', stage: 2, hunger: 0, fedAt: 0 }, 100 * HOUR_MS);
  assert.equal(panel.petId, 'p1');
  assert.equal(panel.hunger, 0);
  assert.equal(panel.producing, false);
  assert.equal(panel.yieldPerHour, 0);
  assert.ok(panel.notice);
  assert.equal(panel.notice.code, 'PET_HUNGER_ZERO');
});

test('面板DTO：正常状态聚合饱食/产出/满阶经验条且无提示', () => {
  const panel = buildPanel({ id: 'p2', stage: 5, exp: 0, hunger: 100, fedAt: 0 }, 0);
  assert.equal(panel.stage, 5);
  assert.equal(panel.stageFull, true);
  assert.equal(panel.expBar.full, true);
  assert.equal(panel.hunger, 100);
  assert.equal(panel.yieldPerHour, 50); // 10 × 5 × 100/100
  assert.equal(panel.producing, true);
  assert.equal(panel.notice, null);
  assert.equal(panel.decayPerHour, 5);
});

test('面板DTO：随时间衰减后的饱食与每小时产出一致', () => {
  // 100 饱食、速率5，6小时后 = 70；stage1 → 10×1×0.7 = 7
  const panel = buildPanel({ id: 'p3', stage: 1, hunger: 100, fedAt: 0 }, 6 * HOUR_MS);
  assert.equal(panel.hunger, 70);
  assert.equal(panel.yieldPerHour, 7);
  assert.equal(panel.notice, null);
});
