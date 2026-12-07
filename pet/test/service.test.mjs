
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPetService } from '../src/service.mjs';
import { HOUR_MS } from '../src/pet.mjs';

const H = HOUR_MS;

test('服务端到端：喂养物化衰减 → 面板DTO → 定时任务按喂养窗口结算 → 重放幂等 → 报表CSV', () => {
  const svc = createPetService();
  svc.createPlayer('u1', { stage: 1, exp: 0, hunger: 100, fedAt: 0, createdAt: 0 });

  // 08:00 锚点喂养
  svc.feedPlayer('u1', { nutrition: 10 }, 0);
  // 22:00（14h 后）：衰减到 30，+70 补满
  const f2 = svc.feedPlayer('u1', { nutrition: 70 }, 14 * H);
  assert.equal(f2.feedLog.hungerBefore, 30);
  assert.equal(f2.feedLog.hungerAfter, 100);
  // 次日 08:00（24h）：10h 衰减到 50，+50 补满
  const f3 = svc.feedPlayer('u1', { nutrition: 50 }, 24 * H);
  assert.equal(f3.feedLog.hungerBefore, 50);
  assert.equal(f3.feedLog.hungerAfter, 100);

  // 面板：24h 喂养后满饱食、无提示、1 阶时产 10
  const panelAt24 = svc.panel('u1', 24 * H);
  assert.equal(panelAt24.hunger, 100);
  assert.equal(panelAt24.yieldPerHour, 10);
  assert.equal(panelAt24.notice, null);
  assert.equal(panelAt24.stageFull, false);

  // 面板：24h 喂养后 6h（t=30h）饱食 70 → 时产 7
  const panelAt30 = svc.panel('u1', 30 * H);
  assert.equal(panelAt30.hunger, 70);
  assert.equal(panelAt30.yieldPerHour, 7);

  // 定时任务在 t=24h 触发：水位从 createdAt=0，结算 [0,24h)
  const cron1 = svc.runCron(24 * H);
  const c1 = cron1.results.find((r) => r.playerId === 'u1');
  assert.equal(c1.inserted, 2);
  assert.equal(c1.total, 166); // 窗口 [0,14)=91 + [14,24)=75
  assert.equal(svc.earnedTotal('u1'), 166);

  // 同一时刻重复触发：水位相同，跳过，不重复发放
  const cron1b = svc.runCron(24 * H);
  assert.equal(cron1b.results[0].skipped, true);
  assert.equal(svc.earnedTotal('u1'), 166);

  // t=48h 再触发：[24,48) 内无新喂养，20h 后触零 → 100
  const cron2 = svc.runCron(48 * H);
  const c2 = cron2.results.find((r) => r.playerId === 'u1');
  assert.equal(c2.inserted, 1);
  assert.equal(c2.total, 100);
  assert.equal(svc.earnedTotal('u1'), 266);

  // 重放历史区间 [0,24h)：校验一致、产出 166；再次幂等入账无新增
  const v = svc.replay('u1', 0, 24 * H);
  assert.equal(v.ok, true);
  assert.equal(v.recomputedTotal, 166);
  const replaySettle = svc.settleRangeFor('u1', 0, 24 * H);
  assert.equal(replaySettle.inserted, 0);
  assert.equal(replaySettle.skipped, 2);
  assert.equal(replaySettle.conflicts.length, 0);
  assert.equal(svc.earnedTotal('u1'), 266);

  // 报表与导出
  const rep = svc.report('u1', 0, 48 * H);
  assert.equal(rep.total, 266);
  assert.equal(rep.segmentCount, 3);
  const csv = svc.exportCsv(['u1']);
  assert.match(csv, /u1/);
  assert.equal(csv.trim().split('\n').length, 4); // 表头 + 3 个窗口
});

test('多玩家隔离 + 零饥饿提示经面板接口返回原因与喂养恢复方式', () => {
  const svc = createPetService();
  svc.createPlayer('a', { stage: 2, hunger: 100, fedAt: 0, createdAt: 0 });
  svc.createPlayer('b', { stage: 1, hunger: 0, fedAt: 0, createdAt: 0 });

  // 玩家 a 为 2 阶，按 08:00 / 22:00 两次喂养，结算当天（产出为 1 阶基准的 2 倍：182+150=332）
  svc.feedPlayer('a', { nutrition: 100 }, 0);
  svc.feedPlayer('a', { nutrition: 70 }, 14 * H);
  const rA = svc.settleRangeFor('a', 0, 24 * H);
  assert.equal(rA.settlement.total, 332);
  assert.equal(rA.inserted, 2);

  // 玩家 b 饱食为 0：面板给出原因（饱食度值）与恢复方式（喂养）
  const pb = svc.panel('b', 10 * H);
  assert.equal(pb.producing, false);
  assert.equal(pb.yieldPerHour, 0);
  assert.ok(pb.notice);
  assert.equal(pb.notice.code, 'PET_HUNGER_ZERO');
  assert.match(pb.notice.reason, /饱食度为 0/);
  assert.match(pb.notice.recovery, /喂养/);
  assert.equal(pb.notice.action, 'feed');

  // 玩家 a 面板正常：2 阶满饱食 → 时产 20
  const pa = svc.panel('a', 0);
  assert.equal(pa.yieldPerHour, 20);
  assert.equal(pa.notice, null);

  // 报表按玩家隔离；CSV 只有有流水的 a
  assert.equal(svc.report('a').total, 332);
  assert.equal(svc.report('b').total, 0);
  const csv = svc.exportCsv();
  assert.match(csv, /^a,/m);
  assert.doesNotMatch(csv, /^b,/m);

  // 接口语义：不存在的玩家面板返回 null（由 HTTP 层映射 404）
  assert.equal(svc.panel('ghost', 0), null);
  assert.throws(() => svc.feedPlayer('ghost', {}, 0), /pet not found/);
});

test('定时任务覆盖全部玩家且各自水位独立', () => {
  const svc = createPetService();
  svc.createPlayer('x', { hunger: 100, fedAt: 0, createdAt: 0 });
  svc.createPlayer('y', { hunger: 100, fedAt: 0, createdAt: 0 });
  svc.feedPlayer('x', { nutrition: 100 }, 0);
  svc.feedPlayer('y', { nutrition: 100 }, 0);

  const cron = svc.runCron(10 * H); // [0,10h) 无内部喂养：100→50 均75 → 10*0.75*10=75
  assert.equal(cron.results.length, 2);
  for (const r of cron.results) {
    assert.equal(r.inserted, 1);
    assert.equal(r.total, 75);
  }
  assert.equal(svc.earnedTotal('x'), 75);
  assert.equal(svc.earnedTotal('y'), 75);

  // 再跑一次不重复
  const again = svc.runCron(10 * H);
  assert.ok(again.results.every((r) => r.skipped === true));
  assert.equal(svc.earnedTotal('x'), 75);
});
