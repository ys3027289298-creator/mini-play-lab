
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  progress,
  unlock,
  gate,
  applyAll,
  describe,
  inferScopeFromText,
  audit,
  canClear,
  rolloverSeason,
  planBackfill,
  runBackfill,
  SCOPES,
} from '../src/achievement.mjs';

test('未达标不算完成', () => {
  assert.equal(progress({ target: 10 }, 3).done, false);
});
test('达标算完成', () => {
  assert.equal(progress({ target: 10 }, 10).done, true);
});
test('进度不超过目标', () => {
  assert.equal(progress({ target: 10 }, 99).current, 10);
});
test('首次解锁成功', () => {
  assert.equal(unlock([], 'a').ok, true);
});
test('重复解锁被拒', () => {
  assert.equal(unlock(['a'], 'a').reason, 'already');
});
test('重复解锁不发奖', () => {
  assert.equal(unlock(['a'], 'a').gained, 0);
});
test('前置满足可解锁', () => {
  assert.equal(gate({ requires: ['a'] }, ['a']).ok, true);
});
test('前置缺失被列出', () => {
  assert.deepEqual(gate({ requires: ['a'] }, []).missing, ['a']);
});
test('批量推进多个成就', () => {
  const r = applyAll([{ id: 'x', target: 5, kind: 'kill' }], {}, { kill: 3 });
  assert.equal(r[0].current, 3);
});

// ---------- 第一处：口径字段把规则文案和实现绑住 ----------

test('文案从 scope 生成：累计口径', () => {
  const text = describe({ id: 'tower', label: '通关层数', target: 100, unit: '层', scope: 'cumulative' });
  assert.equal(text, '累计通关层数达到100层');
});

test('文案从 scope 生成：赛季口径', () => {
  const text = describe({ id: 'kill_s', label: '击败敌人', target: 500, scope: 'season' });
  assert.equal(text, '单赛季击败敌人达到500次');
});

test('没有 scope 的定义拒绝渲染文案', () => {
  assert.throws(() => describe({ id: 'tower', target: 100 }), /scope/);
});

test('旧文案关键词反推口径', () => {
  assert.equal(inferScopeFromText('累计通关一百层（不限赛季）'), 'cumulative');
  assert.equal(inferScopeFromText('本赛季击败500敌人'), 'season');
  assert.equal(inferScopeFromText('随便写写'), null);
});

test('34 条定义全量审计：复现 11 条写累计、9 条按赛季、交集 6 条', () => {
  // 构造与线上同构的数据：11 条文案写累计、9 条实现按赛季，两个集合的交集是 6 条
  const achs = [];
  const cumulativeTextIds = [];
  const seasonScopeIds = [];
  for (let i = 1; i <= 34; i++) {
    const id = `ach_${String(i).padStart(2, '0')}`;
    // 赛季实现：1-9；累计文案：1-6 加 10-14（共 11 条），交集恰好是 1-6
    const implementedAsSeason = i <= 9;
    const textClaimsCumulative = i <= 6 || (i >= 10 && i <= 14);
    if (textClaimsCumulative) cumulativeTextIds.push(id);
    if (implementedAsSeason) seasonScopeIds.push(id);
    achs.push({
      id,
      target: 100,
      kind: 'k',
      scope: implementedAsSeason ? 'season' : 'cumulative',
      text: textClaimsCumulative ? '累计通关一百层（不限赛季）' : '完成指定目标',
    });
  }
  assert.equal(cumulativeTextIds.length, 11);
  assert.equal(seasonScopeIds.length, 9);

  const r = audit(achs);
  assert.equal(r.ok, false);
  // 只有交集 6 条：文案写累计、scope 却绑成赛季
  assert.equal(r.issues.length, 6);
  assert.ok(r.issues.every((x) => x.kind === 'scope_mismatch'));
  assert.deepEqual(r.issues.map((x) => x.id), seasonScopeIds.slice(0, 6));
  assert.deepEqual(r.issues.map((x) => x.id), cumulativeTextIds.slice(0, 6));
  // 审计结果给出按 scope 生成的正确文案，可直接用于替换
  assert.equal(r.issues[0].canonical, '单赛季k达到100次');
});

test('scope 字段补齐且文案一致后审计通过', () => {
  const achs = [
    { id: 'tower', label: '通关层数', target: 100, unit: '层', scope: 'cumulative', text: '累计通关一百层（不限赛季）' },
    { id: 'kill', label: '击败', target: 500, scope: 'season', text: '本赛季击败500' },
  ];
  assert.equal(audit(achs).ok, true);
});

test('缺 scope 的定义被审计标为 unbound，而不是默默按某个口径跑', () => {
  const r = audit([{ id: 'x', target: 10, text: '累计达标' }]);
  assert.equal(r.issues[0].kind, 'scope_unbound');
});

test('生成文案与 scope 始终一致：34 条全部通过自洽检查', () => {
  const achs = [];
  for (let i = 0; i < 34; i++) {
    achs.push({ id: `a${i}`, label: '项', target: 10, scope: SCOPES[i % 2], text: describe({ id: `a${i}`, label: '项', target: 10, scope: SCOPES[i % 2] }) });
  }
  assert.equal(audit(achs).ok, true);
});

// ---------- 第二处：结算与清理的顺序由依赖显式表达 ----------

function makeSeasonState() {
  // 卡在九十九层的玩家：赛季成就差一层不发；赛季击杀达标该发
  return {
    season: 3,
    settled: false,
    players: [
      {
        id: 'p99',
        progress: { tower_s: 99, kill_s: 500, lifetime: 300 },
        unlocked: [],
      },
      {
        id: 'p2',
        progress: { tower_s: 100, kill_s: 10, lifetime: 50 },
        unlocked: [],
      },
    ],
  };
}

const SEASON_ACHS = [
  { id: 'tower_s', target: 100, scope: 'season' },
  { id: 'kill_s', target: 500, scope: 'season' },
  { id: 'lifetime', target: 200, scope: 'cumulative' },
];

test('未结算时清理任务被前置依赖拦住', () => {
  assert.deepEqual(canClear({ settled: false }), { ok: false, reason: 'not_settled' });
  assert.deepEqual(canClear({ settled: true }), { ok: true });
});

test('赛季切换：先结算后清零，顺序在函数内写死', () => {
  const r = rolloverSeason(makeSeasonState(), SEASON_ACHS, 1000);
  assert.equal(r.ok, true);
  assert.equal(r.nextSeason, 4);
  // p99 的 kill_s 达标发奖，tower_s 99 层不发；p2 的 tower_s 达标发奖
  assert.deepEqual(r.grants, [
    { player: 'p99', achievement: 'kill_s' },
    { player: 'p2', achievement: 'tower_s' },
  ]);
});

test('赛季口径进度结算后清零，累计口径一条不动', () => {
  const r = rolloverSeason(makeSeasonState(), SEASON_ACHS, 1000);
  const p99 = r.players.find((p) => p.id === 'p99');
  assert.equal(p99.progress.tower_s, undefined);
  assert.equal(p99.progress.kill_s, undefined);
  assert.equal(p99.progress.lifetime, 300); // 累计成就跨赛季保留
});

test('九十九层玩家不会在结算时误发通关成就', () => {
  const r = rolloverSeason(makeSeasonState(), SEASON_ACHS, 1000);
  const p99 = r.players.find((p) => p.id === 'p99');
  assert.ok(!p99.unlocked.includes('tower_s'));
});

test('已结算的赛季拒绝重复结算，避免重复发奖', () => {
  const first = rolloverSeason(makeSeasonState(), SEASON_ACHS, 1000);
  const second = rolloverSeason({ season: 3, settled: true, players: first.players }, SEASON_ACHS, 2000);
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'already_settled');
});

test('结算完成后清理前置条件才放行', () => {
  const r = rolloverSeason(makeSeasonState(), SEASON_ACHS, 1000);
  assert.equal(canClear({ settled: r.settled }).ok, true);
});

// ---------- 第三处：补发，先算影响面再按成就编号分批跑 ----------

// 三个赛季的留痕：h1 三个赛季累计达标但从没发过；h2 未达标
const HISTORY = [
  { id: 'h1', playerId: 'p1', achievementId: 'tower', season: 1, value: 100, rewarded: false },
  { id: 'h2', playerId: 'p1', achievementId: 'tower', season: 2, value: 60, rewarded: false },
  { id: 'h3', playerId: 'p2', achievementId: 'tower', season: 3, value: 120, rewarded: false },
  { id: 'h4', playerId: 'p3', achievementId: 'kill_s', season: 3, value: 999, rewarded: false },
];
const CUM_ACHS = [
  { id: 'tower', target: 100, scope: 'cumulative' },
  { id: 'kill_s', target: 500, scope: 'season' },
];

test('补发预演只数累计口径且达标未发的记录', () => {
  const plan = planBackfill(HISTORY, CUM_ACHS, { batchSize: 1 });
  assert.equal(plan.ok, true);
  assert.equal(plan.dryRun, true);
  assert.deepEqual(plan.plan, ['h1', 'h3']); // h2 不达标，h4 是赛季口径
  assert.equal(plan.total, 2);
  assert.equal(plan.affectedPlayers, 2);
  assert.equal(plan.byAchievement.tower, 2);
  assert.equal(plan.batches, 2);
});

test('补发支持按成就编号过滤', () => {
  const plan = planBackfill(HISTORY, CUM_ACHS, { achievementId: 'tower' });
  assert.equal(plan.total, 2);
  const none = planBackfill(HISTORY, CUM_ACHS, { achievementId: 'kill_s' });
  assert.equal(none.total, 0); // 赛季口径不走累计补发
});

test('非法批次大小被拒', () => {
  assert.equal(planBackfill(HISTORY, CUM_ACHS, { batchSize: 0 }).reason, 'bad_batch_size');
});

test('补发执行：按批次发，留痕翻转并记录补发时间', () => {
  const plan = planBackfill(HISTORY, CUM_ACHS, { batchSize: 1 });
  const r0 = runBackfill(HISTORY, CUM_ACHS, plan, 0, 9000);
  assert.equal(r0.ok, true);
  assert.deepEqual(r0.granted.map((g) => g.id), ['h1']);
  const updated = r0.records.find((x) => x.id === 'h1');
  assert.equal(updated.rewarded, true);
  assert.equal(updated.backfilledAt, 9000);
  assert.equal(r0.done, false);
});

test('补发幂等：重跑同一批次全部跳过，不重复发奖', () => {
  const plan = planBackfill(HISTORY, CUM_ACHS, { batchSize: 1 });
  const first = runBackfill(HISTORY, CUM_ACHS, plan, 0, 9000);
  const second = runBackfill(first.records, CUM_ACHS, plan, 0, 9001);
  assert.equal(second.granted.length, 0);
  assert.deepEqual(second.skipped, [{ id: 'h1', reason: 'already' }]);
});

test('预演之后定义变了：执行时逐条复核，不再达标的跳过', () => {
  const plan = planBackfill(HISTORY, CUM_ACHS, { batchSize: 10 });
  // 目标从 100 抬到 110：h1(100) 不再达标，h3(120) 仍达标
  const changed = [{ id: 'tower', target: 110, scope: 'cumulative' }, CUM_ACHS[1]];
  const r = runBackfill(HISTORY, changed, plan, 0, 9000);
  assert.deepEqual(r.granted.map((g) => g.id), ['h3']);
  assert.deepEqual(r.skipped, [{ id: 'h1', reason: 'not_qualified' }]);
});

test('批次号越界被拒', () => {
  const plan = planBackfill(HISTORY, CUM_ACHS, { batchSize: 1 });
  assert.equal(runBackfill(HISTORY, CUM_ACHS, plan, 5, 9000).reason, 'bad_batch');
});

test('全部批次跑完标记 done，影响面与预演一致', () => {
  const plan = planBackfill(HISTORY, CUM_ACHS, { batchSize: 1 });
  const r0 = runBackfill(HISTORY, CUM_ACHS, plan, 0, 9000);
  const r1 = runBackfill(r0.records, CUM_ACHS, plan, 1, 9001);
  assert.equal(r1.done, true);
  assert.equal(r1.granted.length + r0.granted.length, plan.total);
});
