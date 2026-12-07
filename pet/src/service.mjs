
// 宠物运营服务层：把纯领域规则接到“数据库 + 定时任务 + 面板接口 + 报表导出”上。
//
// 生产形态对应：
//   db.pets       -> pet 表（当前阶数/经验/最近一次喂养后的饱食度与时间）
//   db.feedLogs   -> pet_feed_log 表（每次喂养的时间戳，是结算窗口的切边界）
//   db.ledger     -> pet_settlement 表（按稳定窗口 key 幂等入账的产出流水）
//   runCron(now)  -> 定时任务（每小时触发一次），只负责触发结算，
//                    真正的窗口边界由喂养时间戳决定，不使用自然小时切窗。
//   panel(...)    -> 前端面板读取的接口视图模型
//   report/export -> 导出报表，可按玩家看历史产出
//
// 内存实现零依赖、可直接 node --test；换成真实 DB 时把 Map/数组换成表查询，
// 结算与幂等逻辑（settle.mjs / pet.mjs）原样复用。

import {
  feed as feedPet,
  satietyAt,
  buildPanel,
  DECAY_PER_HOUR,
  STAGE_CAP,
  FULL_HUNGER,
} from './pet.mjs';
import {
  createLedger,
  settleRangeIntoLedger,
  replayVerify,
  buildPlayerReport,
  settlementsToCsv,
} from './settle.mjs';

export function createMemoryDb() {
  return {
    pets: new Map(),       // playerId -> pet row
    feedLogs: [],          // 喂养流水
    ledger: createLedger(),// 结算流水（幂等台账）
    watermarks: new Map(), // playerId -> 已结算到的时间戳（定时任务水位）
    feedSeq: 0,
  };
}

export function createPetService(db = createMemoryDb(), options = {}) {
  const base = options.base ?? 10;
  const cap = options.cap ?? STAGE_CAP;
  const perHour = options.perHour ?? DECAY_PER_HOUR;

  function createPlayer(playerId, init = {}) {
    if (db.pets.has(playerId)) return db.pets.get(playerId);
    const pet = {
      id: playerId,
      stage: init.stage ?? 1,
      exp: init.exp ?? 0,
      hunger: init.hunger ?? FULL_HUNGER,
      fedAt: init.fedAt ?? null,
      createdAt: init.createdAt ?? null,
    };
    db.pets.set(playerId, pet);
    return pet;
  }

  function getPet(playerId) {
    return db.pets.get(playerId) ?? null;
  }

  // 喂养接口：先把“按时间衰减后的当前饱食度”物化，再叠加食物营养，
  // 然后写宠物表与喂养流水（喂养时间戳即后续结算窗口边界）。
  function feedPlayer(playerId, item, now) {
    const pet = db.pets.get(playerId);
    if (!pet) throw new Error(`pet not found: ${playerId}`);
    const currentHunger = pet.fedAt == null
      ? (pet.hunger ?? FULL_HUNGER)
      : satietyAt(pet, now, perHour);
    const hungerBefore = Math.round(currentHunger * 1000) / 1000;
    const updated = feedPet({ ...pet, hunger: currentHunger }, item, now);
    db.pets.set(playerId, updated);
    const log = {
      id: ++db.feedSeq,
      playerId,
      at: now,
      nutrition: item?.nutrition ?? 10,
      hungerBefore,
      hungerAfter: updated.hunger,
    };
    db.feedLogs.push(log);
    return { pet: updated, feedLog: log };
  }

  // 前端面板接口：返回 DTO（含封顶满条、饱食度、产出、零饥饿提示）。
  function panel(playerId, now) {
    const pet = db.pets.get(playerId);
    if (!pet) return null;
    return buildPanel(pet, now, { base, cap, perHour });
  }

  // 从喂养流水 + 宠物表还原区间起点饱食度与区间内喂养边界。
  function rangeContext(playerId, from, to) {
    const logs = db.feedLogs
      .filter((l) => l.playerId === playerId)
      .sort((a, b) => a.at - b.at || a.id - b.id);

    const upToFrom = logs.filter((l) => l.at <= from);
    const last = upToFrom[upToFrom.length - 1] ?? null;

    let stateAtFrom;
    if (last) {
      stateAtFrom = last.at === from
        ? last.hungerAfter
        : satietyAt({ hunger: last.hungerAfter, fedAt: last.at }, from, perHour);
    } else {
      const pet = db.pets.get(playerId);
      stateAtFrom = pet
        ? satietyAt(pet, from, perHour)
        : FULL_HUNGER;
    }

    const feeds = logs
      .filter((l) => l.at > from && l.at < to)
      .map((l) => ({ at: l.at, hungerAfter: l.hungerAfter }));

    const pet = db.pets.get(playerId);
    return { stateAtFrom, feeds, stage: pet?.stage ?? 1 };
  }

  // 结算任意指定区间（重放/补算/报表都走这里），结果幂等入账。
  function settleRangeFor(playerId, from, to, meta = {}) {
    const ctx = rangeContext(playerId, from, to);
    const range = {
      playerId,
      from,
      to,
      stateAtFrom: ctx.stateAtFrom,
      feeds: ctx.feeds,
      base,
      stage: ctx.stage,
      perHour,
    };
    return settleRangeIntoLedger(range, db.ledger, { settledAt: to, ...meta });
  }

  // 重放校验：同一区间再算一次并与台账比对。
  function replay(playerId, from, to) {
    const ctx = rangeContext(playerId, from, to);
    return replayVerify({
      playerId, from, to,
      stateAtFrom: ctx.stateAtFrom,
      feeds: ctx.feeds,
      base,
      stage: ctx.stage,
      perHour,
    }, db.ledger);
  }

  // 定时任务入口：每小时触发，按玩家从上次水位结算到 now。
  // 窗口在 settle.mjs 内按喂养时间戳切分；水位推进保证相邻任务区间半开衔接。
  function runCron(now) {
    const results = [];
    for (const playerId of db.pets.keys()) {
      const pet = db.pets.get(playerId);
      const from = db.watermarks.get(playerId) ?? pet.createdAt ?? pet.fedAt ?? now;
      if (!(now > from)) {
        results.push({ playerId, skipped: true, reason: 'no-new-time' });
        continue;
      }
      const r = settleRangeFor(playerId, from, now, { source: 'cron' });
      db.watermarks.set(playerId, now);
      results.push({
        playerId,
        from,
        to: now,
        inserted: r.inserted,
        skipped: r.skipped,
        conflicts: r.conflicts.length,
        total: r.settlement.total,
      });
    }
    return { ranAt: now, results };
  }

  // 玩家历史产出报表
  function report(playerId, from = -Infinity, to = Infinity) {
    return buildPlayerReport(playerId, db.ledger, { from, to });
  }

  // 导出 CSV（全部玩家或指定玩家），可按玩家筛选历史产出。
  function exportCsv(playerIds = null, from = -Infinity, to = Infinity) {
    const ids = playerIds ?? [...db.pets.keys()];
    const reports = ids.map((id) => buildPlayerReport(id, db.ledger, { from, to }));
    return settlementsToCsv(reports.flatMap((r) => r.segments));
  }

  function earnedTotal(playerId) {
    return db.ledger.totalFor(playerId);
  }

  return {
    db,
    createPlayer,
    getPet,
    feedPlayer,
    panel,
    settleRangeFor,
    replay,
    runCron,
    report,
    exportCsv,
    earnedTotal,
  };
}
