
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOUR_MS } from '../src/pet.mjs';
import {
  settleRange,
  createLedger,
  settleRangeIntoLedger,
  replayVerify,
  buildPlayerReport,
  settlementsToCsv,
  segmentKey,
} from '../src/settle.mjs';

const H = HOUR_MS;

// 标准 7 天喂养计划：区间 [day0 08:00, day7 08:00)，
// 起点锚为 day0 08:00 喂养（饱食100），区间内每天 22:00 与次日 08:00 为边界。
function weekRange(overrides = {}) {
  const feeds = [];
  for (let d = 0; d < 7; d += 1) {
    if (d > 0) feeds.push({ at: 24 * d * H, hungerAfter: 100 }); // 08:00
    feeds.push({ at: (24 * d + 14) * H, hungerAfter: 100 });    // 22:00
  }
  return {
    playerId: 'p',
    from: 0,
    to: 7 * 24 * H,
    stateAtFrom: 100,
    feeds,
    base: 10,
    stage: 1,
    perHour: 5,
    ...overrides,
  };
}

test('窗口按喂养时间戳切分：一天 [0,24h) 内 14h 处喂养 → 两个窗口，时长不重不漏', () => {
  const r = settleRange({
    playerId: 'p',
    from: 0,
    to: 24 * H,
    stateAtFrom: 100,
    feeds: [{ at: 14 * H, hungerAfter: 100 }],
  });
  assert.equal(r.segments.length, 2);
  assert.deepEqual(
    r.segments.map((s) => [s.start, s.end]),
    [[0, 14 * H], [14 * H, 24 * H]],
  );
  assert.equal(r.segments.reduce((a, s) => a + s.hours, 0), 24);
  // [0,14)：100→30 梯形均 65 → 10*0.65*14 = 91
  assert.equal(r.segments[0].amount, 91);
  // [14,24)：喂养重置100，10h → 50，均75 → 10*0.75*10 = 75
  assert.equal(r.segments[1].amount, 75);
  assert.equal(r.total, 166);
});

test('喂养落在自然小时中间(09:30)：边界切在喂养戳而非整点', () => {
  const from = 9 * H;
  const r = settleRange({
    playerId: 'p',
    from,
    to: 10 * H,
    stateAtFrom: 95, // 08:00 喂过100，到09:00 衰减1h → 95
    feeds: [{ at: 9.5 * H, hungerAfter: 100 }],
  });
  assert.deepEqual(
    r.segments.map((s) => [s.start - from, s.end - from]),
    [[0, 0.5 * H], [0.5 * H, H]],
  );
  assert.equal(r.segments[0].hours, 0.5);
  assert.equal(r.segments[1].hours, 0.5);
});

test('事故速率50：喂养后2小时即触零，当天产出从166塌到20', () => {
  const fixed = settleRange({
    playerId: 'p', from: 0, to: 24 * H, stateAtFrom: 100,
    feeds: [{ at: 14 * H, hungerAfter: 100 }], perHour: 5,
  });
  const broken = settleRange({
    playerId: 'p', from: 0, to: 24 * H, stateAtFrom: 100,
    feeds: [{ at: 14 * H, hungerAfter: 100 }], perHour: 50,
  });
  assert.equal(fixed.total, 166);
  // 每个喂养窗口只有头 2 小时有产出（均饱食50 → 10*0.5*2=10）
  assert.equal(broken.segments.length, 2);
  assert.equal(broken.total, 20);
  assert.ok(broken.total < fixed.total * 0.15);
});

test('修复速率5下标准一周：14个喂养窗口，总产出1162，最低谷值30', () => {
  const r = settleRange(weekRange());
  assert.equal(r.segments.length, 14);
  assert.equal(r.total, 1162);
  assert.equal(Math.min(...r.segments.map((s) => s.endHunger)), 30);
  // 所有窗口时长之和 = 168h
  assert.equal(r.segments.reduce((a, s) => a + s.hours, 0), 168);
});

test('触零后零产出尾部被切出，不会按负饱食计算', () => {
  const r = settleRange({
    playerId: 'p', from: 0, to: 24 * H, stateAtFrom: 10,
    feeds: [], perHour: 5, // 10/5 = 2h 后触零
  });
  assert.equal(r.segments.length, 1); // 窗口仍是一个（触零点是内部数学切分，不产生结算窗口）
  assert.equal(r.segments[0].endHunger, 0);
  // 前2h：10→0 均5 → 10*0.05*2 = 1；后22h为0
  assert.equal(r.segments[0].amount, 1);
});

test('稳定 key 只依赖玩家与边界时间戳', () => {
  assert.equal(segmentKey('p', 0, 14 * H), `p#0#${14 * H}`);
  const a = settleRange(weekRange());
  const b = settleRange(weekRange());
  assert.deepEqual(a.segments.map((s) => s.key), b.segments.map((s) => s.key));
});

test('同一段时间重放两次：纯计算结果深相等、总产出相同', () => {
  const a = settleRange(weekRange());
  const b = settleRange(weekRange());
  assert.deepEqual(b, a);
  assert.equal(a.total, b.total);
});

test('台账幂等：同一区间入账两次，第二次全部跳过、无冲突、总额不变', () => {
  const ledger = createLedger();
  const range = weekRange();
  const r1 = settleRangeIntoLedger(range, ledger);
  const totalAfterFirst = ledger.totalFor('p');
  assert.equal(r1.inserted, r1.settlement.segments.length);
  assert.equal(r1.skipped, 0);
  assert.equal(r1.conflicts.length, 0);
  assert.equal(totalAfterFirst, 1162);

  const r2 = settleRangeIntoLedger(range, ledger);
  assert.equal(r2.inserted, 0);
  assert.equal(r2.skipped, r1.settlement.segments.length);
  assert.equal(r2.conflicts.length, 0);
  assert.equal(ledger.size(), r1.settlement.segments.length);
  assert.equal(ledger.totalFor('p'), totalAfterFirst);

  // 第三次重放依然一致
  const r3 = settleRangeIntoLedger(range, ledger);
  assert.equal(r3.inserted, 0);
  assert.equal(ledger.totalFor('p'), 1162);
});

test('replayVerify：重算与台账逐窗口一致；缺行/金额冲突可检出', () => {
  const range = weekRange();
  const settlement = settleRange(range);

  // 完整入账 → 校验通过
  const ledger = createLedger();
  settleRangeIntoLedger(range, ledger);
  const ok = replayVerify(range, ledger);
  assert.equal(ok.ok, true);
  assert.equal(ok.mismatches.length, 0);
  assert.equal(ok.recomputedTotal, 1162);

  // 只入第一个窗口 → 其余窗口 missing
  const partial = createLedger();
  partial.record(settlement.segments[0]);
  const missing = replayVerify(range, partial);
  assert.equal(missing.ok, false);
  assert.ok(missing.mismatches.some((m) => m.problem === 'missing'));

  // 同 key 写入被篡改的金额 → 入账冲突，重放校验报 amount
  const tampered = createLedger();
  tampered.record({ ...settlement.segments[0], amount: settlement.segments[0].amount + 999 });
  const conflictResult = settleRangeIntoLedger(range, tampered);
  assert.equal(conflictResult.conflicts.length, 1);
  assert.equal(conflictResult.conflicts[0].status, 'conflict');
  const verifyTampered = replayVerify(range, tampered);
  assert.equal(verifyTampered.ok, false);
  assert.ok(verifyTampered.mismatches.some((m) => m.problem === 'amount'));
});

test('不同玩家的窗口 key 与台账互不干扰', () => {
  const ledger = createLedger();
  settleRangeIntoLedger(weekRange({ playerId: 'alice' }), ledger);
  settleRangeIntoLedger(weekRange({ playerId: 'bob' }), ledger);
  assert.equal(ledger.totalFor('alice'), 1162);
  assert.equal(ledger.totalFor('bob'), 1162);
  assert.equal(ledger.size(), 28);
  assert.equal(replayVerify(weekRange({ playerId: 'alice' }), ledger).ok, true);
});

test('玩家历史报表：汇总总量、窗口数并按天分组', () => {
  const ledger = createLedger();
  const day = {
    playerId: 'alice', from: 0, to: 24 * H, stateAtFrom: 100,
    feeds: [{ at: 14 * H, hungerAfter: 100 }], base: 10, stage: 1, perHour: 5,
  };
  settleRangeIntoLedger(day, ledger);
  settleRangeIntoLedger({ ...day, playerId: 'bob' }, ledger);

  const rep = buildPlayerReport('alice', ledger);
  assert.equal(rep.total, 166);
  assert.equal(rep.segmentCount, 2);
  assert.equal(rep.days.length, 1);
  assert.equal(rep.days[0].amount, 166);
  assert.equal(buildPlayerReport('nobody', ledger).total, 0);
});

test('报表支持区间过滤', () => {
  const ledger = createLedger();
  settleRangeIntoLedger(weekRange({ playerId: 'p' }), ledger);
  const rep = buildPlayerReport('p', ledger, { from: 0, to: 24 * H });
  assert.equal(rep.total, 166); // 只有第一天两个窗口落在 [0,24h)
  assert.equal(rep.segmentCount, 2);
});

test('CSV 导出含表头、按玩家可筛选的每行窗口记录', () => {
  const ledger = createLedger();
  const day = {
    from: 0, to: 24 * H, stateAtFrom: 100,
    feeds: [{ at: 14 * H, hungerAfter: 100 }], base: 10, stage: 1, perHour: 5,
  };
  settleRangeIntoLedger({ ...day, playerId: 'alice' }, ledger);
  settleRangeIntoLedger({ ...day, playerId: 'bob' }, ledger);

  const csv = settlementsToCsv(ledger.rows());
  const lines = csv.trim().split('\n');
  assert.equal(lines[0].split(',')[0], 'playerId');
  assert.equal(lines.length, 5); // 表头 + 4 个窗口行
  assert.match(csv, /alice/);
  assert.match(csv, /bob/);
  assert.match(csv, /^alice,/m);
  // 金额列存在且为整数
  assert.match(csv, /,91,/);
});

test('非法区间抛错', () => {
  assert.throws(() => settleRange({ playerId: 'p', from: 10, to: 5 }), /区间无效/);
});
