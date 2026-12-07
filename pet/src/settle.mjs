
// 结算：窗口按“喂养时间戳”切，而不是按自然小时切。
//
// 旧实现由定时任务按自然小时 [H:00, H+1:00) 结算：玩家在窗口中间喂养时，
// 饱食度轨迹在窗口内发生跳变/重置，整段按窗口末状态计算会把喂养前的部分
// 多算或漏算；重放同一时段还可能因为窗口边界依赖当前时钟而得到不同结果。
//
// 本模块的做法：
//   1. 边界 = 结算区间起点/终点 + 区间内每次喂养的时间戳；
//   2. 相邻边界之间没有喂养，饱食度按速率线性下降（触底钳 0，触底点再切一刀）；
//   3. 段内产出用公式对时间积分（线性饱食 → 梯形平均），段金额固定取整策略；
//   4. 每个喂养窗口生成稳定 key（playerId + start + end），入账幂等，
//      同一时段重放两次结果完全一致，重复结算被跳过而不是重复发放。

import { HOUR_MS, FULL_HUNGER, DECAY_PER_HOUR } from './pet.mjs';

export const DAY_MS = 24 * HOUR_MS;

// 稳定的窗口标识：只依赖玩家与窗口边界时间戳，与执行次数、当前时钟无关。
export function segmentKey(playerId, start, end) {
  return `${playerId}#${start}#${end}`;
}

function roundAmount(raw) {
  // 资源以整数发放；固定 Math.round 策略保证重放一致。
  return Math.round(raw);
}

// 计算单个无喂养段 [start, end) 内的产出。
// startHunger 为段起点饱食度；rate 单位：饱食度/小时。
function pieceYield({ start, end, startHunger, rate, base, stage }) {
  const hours = (end - start) / HOUR_MS;
  if (hours <= 0) return null;

  // 饱食度触 0 的时刻：s(t) = startHunger - rate * tHours
  let zeroAt = null;
  if (rate > 0 && startHunger > 0) {
    zeroAt = start + (startHunger / rate) * HOUR_MS;
  }

  const pieces = [];
  if (zeroAt !== null && zeroAt < end) {
    // 衰减到 0 的部分：起点 startHunger，终点 0
    pieces.push({
      start,
      end: zeroAt,
      hours: (zeroAt - start) / HOUR_MS,
      avgHunger: startHunger / 2,
      kind: 'decay',
    });
    // 触底后的零产出部分
    pieces.push({ start: zeroAt, end, hours: (end - zeroAt) / HOUR_MS, avgHunger: 0, kind: 'zero' });
  } else {
    const endHunger = Math.max(0, startHunger - rate * hours);
    pieces.push({
      start,
      end,
      hours,
      avgHunger: (startHunger + endHunger) / 2,
      kind: endHunger <= 0 ? 'zero' : 'decay',
    });
  }

  let rawYield = 0;
  for (const p of pieces) {
    // 产出公式：base * stage * (hunger/100)，按小时速率对时长积分
    rawYield += base * stage * (p.avgHunger / 100) * p.hours;
  }

  const endHunger = Math.max(0, startHunger - rate * hours);
  return {
    start,
    end,
    hours,
    startHunger,
    endHunger,
    avgHunger: rawYield > 0 ? (rawYield / (base * stage * hours / 100 || 1)) : 0,
    rawYield,
    amount: roundAmount(rawYield),
    pieces,
  };
}

/**
 * 纯计算：结算一个区间。
 * @param {string|number} playerId
 * @param {number} from 区间起点 ms（含）
 * @param {number} to   区间终点 ms（不含）
 * @param {number} stateAtFrom 区间起点的饱食度（由服务层从最近喂养记录物化得到）
 * @param {Array<{at:number, hungerAfter?:number, hunger?:number}>} feeds
 *        区间内的喂养事件（按 at 排序均可，内部会排序）；at 必须严格在 (from,to) 内。
 * @param {number} base 基础产出值
 * @param {number} stage 阶数
 * @param {number} perHour 饱食度衰减速率（默认由喂养节奏反推的 5）
 */
export function settleRange({
  playerId,
  from,
  to,
  stateAtFrom = 100,
  feeds = [],
  base = 10,
  stage = 1,
  perHour = DECAY_PER_HOUR,
}) {
  if (!(to > from)) throw new Error(`settleRange: 区间无效 from=${from} to=${to}`);

  const cuts = feeds
    .filter((f) => Number.isFinite(f.at) && f.at > from && f.at < to)
    .map((f) => ({ at: f.at, hungerAfter: f.hungerAfter ?? f.hunger ?? FULL_HUNGER }))
    .sort((a, b) => a.at - b.at);

  const segments = [];
  let cursor = from;
  let hunger = stateAtFrom;

  const pushWindow = (winStart, winEnd, startHunger) => {
    const y = pieceYield({
      start: winStart,
      end: winEnd,
      startHunger,
      rate: perHour,
      base,
      stage,
    });
    if (!y) return;
    segments.push({
      key: segmentKey(playerId, winStart, winEnd),
      playerId,
      start: winStart,
      end: winEnd,
      hours: y.hours,
      startHunger: round3(y.startHunger),
      endHunger: round3(y.endHunger),
      avgHunger: round3(y.avgHunger),
      rawYield: round6(y.rawYield),
      amount: y.amount,
    });
  };

  for (const cut of cuts) {
    if (cut.at > cursor) pushWindow(cursor, cut.at, hunger);
    // 喂养边界：饱食度跳变到喂养后的值，下一段从新轨迹开始
    cursor = cut.at;
    hunger = cut.hungerAfter;
  }
  pushWindow(cursor, to, hunger);

  const totalRaw = segments.reduce((s, seg) => s + seg.rawYield, 0);
  const total = segments.reduce((s, seg) => s + seg.amount, 0);

  return {
    playerId,
    from,
    to,
    perHour,
    base,
    stage,
    feedBoundaries: cuts.map((c) => c.at),
    segments,
    totalRaw: round6(totalRaw),
    total,
  };
}

const round3 = (n) => Math.round(n * 1000) / 1000;
function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

// 结算台账（对应数据库 pet_settlement 表）。内存实现，接口与 DB 一致，
// 生产环境把 record 换成 INSERT ... ON CONFLICT(key) DO NOTHING 即可。
export function createLedger() {
  const rows = new Map();

  return {
    size() {
      return rows.size;
    },
    get(key) {
      return rows.get(key) ?? null;
    },
    rows() {
      return [...rows.values()].sort((a, b) => (a.start - b.start) || (a.key < b.key ? -1 : 1));
    },
    // 幂等入账：同一稳定 key 只发放一次；金额不一致视为冲突（边界不稳定信号）。
    record(seg, { settledAt } = {}) {
      const existing = rows.get(seg.key);
      if (existing) {
        if (existing.amount !== seg.amount) {
          return { status: 'conflict', key: seg.key, existing, incoming: seg };
        }
        return { status: 'skipped', key: seg.key, row: existing };
      }
      const row = {
        key: seg.key,
        playerId: seg.playerId,
        start: seg.start,
        end: seg.end,
        hours: seg.hours,
        avgHunger: seg.avgHunger,
        rawYield: seg.rawYield,
        amount: seg.amount,
        settledAt: settledAt ?? seg.end,
      };
      rows.set(seg.key, row);
      return { status: 'inserted', key: seg.key, row };
    },
    totalFor(playerId) {
      let sum = 0;
      for (const row of rows.values()) {
        if (row.playerId === playerId) sum += row.amount;
      }
      return sum;
    },
  };
}

// 计算并把结果幂等写入台账。定时任务与“重放”都走这一个入口，
// 因此同一段时间重放两次的产出必然相同。
export function settleRangeIntoLedger(range, ledger, meta = {}) {
  const settlement = settleRange(range);
  const results = [];
  const conflicts = [];
  for (const seg of settlement.segments) {
    const r = ledger.record(seg, meta);
    results.push(r);
    if (r.status === 'conflict') conflicts.push(r);
  }
  return {
    settlement,
    inserted: results.filter((r) => r.status === 'inserted').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    conflicts,
    ledgerTotal: ledger.totalFor(range.playerId),
  };
}

// 重放校验：用相同输入重新计算，逐窗口比对台账金额。
// 返回 ok=false 即说明窗口边界/计算不稳定（或台账被篡改）。
export function replayVerify(range, ledger) {
  const settlement = settleRange(range);
  const mismatches = [];
  for (const seg of settlement.segments) {
    const row = ledger.get(seg.key);
    if (!row) {
      mismatches.push({ key: seg.key, problem: 'missing', expected: seg.amount });
    } else if (row.amount !== seg.amount) {
      mismatches.push({ key: seg.key, problem: 'amount', expected: seg.amount, actual: row.amount });
    }
  }
  return {
    ok: mismatches.length === 0,
    playerId: range.playerId,
    from: range.from,
    to: range.to,
    recomputedTotal: settlement.total,
    ledgerTotal: ledger.totalFor(range.playerId),
    segmentCount: settlement.segments.length,
    mismatches,
  };
}

// 按玩家的历史产出报表（导出报表数据源）。按 UTC 自然日分组，
// 分组键只依赖时间戳，重放结果稳定。
export function buildPlayerReport(playerId, ledgerOrRows, { from = -Infinity, to = Infinity } = {}) {
  const allRows = Array.isArray(ledgerOrRows) ? ledgerOrRows : ledgerOrRows.rows();
  const rows = allRows
    .filter((r) => r.playerId === playerId)
    .filter((r) => r.end > from && r.start < to)
    .sort((a, b) => a.start - b.start);

  const dayMap = new Map();
  for (const r of rows) {
    const dayStart = Math.floor(r.start / DAY_MS) * DAY_MS;
    const day = new Date(dayStart).toISOString().slice(0, 10);
    if (!dayMap.has(day)) {
      dayMap.set(day, { day, dayStart, amount: 0, segmentCount: 0 });
    }
    const d = dayMap.get(day);
    d.amount += r.amount;
    d.segmentCount += 1;
  }

  return {
    playerId,
    from,
    to,
    total: rows.reduce((s, r) => s + r.amount, 0),
    segmentCount: rows.length,
    days: [...dayMap.values()].sort((a, b) => a.dayStart - b.dayStart),
    segments: rows,
  };
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// 导出 CSV：每行一个结算窗口，带 playerId，可在报表工具里按玩家筛选历史产出。
export function settlementsToCsv(rows) {
  const header = ['playerId', 'date', 'start', 'end', 'startIso', 'endIso', 'hours', 'avgHunger', 'amount', 'key'];
  const lines = [header.join(',')];
  const sorted = [...rows].sort((a, b) => (a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : a.start - b.start));
  for (const r of sorted) {
    const day = new Date(Math.floor(r.start / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
    lines.push([
      csvCell(r.playerId),
      day,
      r.start,
      r.end,
      new Date(r.start).toISOString(),
      new Date(r.end).toISOString(),
      r.hours ?? '',
      r.avgHunger ?? '',
      r.amount,
      csvCell(r.key),
    ].join(','));
  }
  return `${lines.join('\n')}\n`;
}

export function reportsToCsv(reports) {
  const rows = reports.flatMap((rep) => rep.segments);
  return settlementsToCsv(rows);
}
