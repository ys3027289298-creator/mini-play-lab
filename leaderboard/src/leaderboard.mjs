
// 排行榜：排序、并列、分页、刷新、赛季结算、档位归属、幂等发放

// 展示用排行榜每 5 分钟刷新一次（缓存节奏）。结算时钟触发时，展示快照可能还是
// 5 分钟前的旧数据，所以结算路径不许读这份缓存，必须当场重读数据源现算名次。
export const BOARD_REFRESH_MS = 5 * 60 * 1000;

// ── 名次计算 ──────────────────────────────────────────────────────────────

// 同分次级排序依据：达到该分数的时间（epoch 毫秒），越早达成越靠前。
// 标准字段 achievedAt；兼容 scoreAt / reachedAt 两种历史命名。
function achievedAtOf(p) {
  const t = p.achievedAt ?? p.scoreAt ?? p.reachedAt;
  return typeof t === "number" && Number.isFinite(t) ? t : undefined;
}

// 排序 + 竞赛排名（1224 名次法）：
//  1. 分数降序；
//  2. 同分时按“达到该分数的时间”升序——业务公平口径：先打到这个分的人在前；
//     不再按随机生成的玩家编号排序，否则同分先后完全看运气；
//  3. 达分时间也相同（或数据缺失）时，按输入顺序稳定兜底，结果仍确定。
// 同名次的人 rank 相同；下一个不同分数的人名次跳过被并列占用的位置。
export function rank(players, { tieBreak = "achievedAt" } = {}) {
  const indexed = players.map((p, index) => ({ p, index }));
  indexed.sort((a, b) => {
    if (b.p.score !== a.p.score) return b.p.score - a.p.score;
    if (tieBreak === "achievedAt") {
      const ta = achievedAtOf(a.p);
      const tb = achievedAtOf(b.p);
      if (ta !== undefined || tb !== undefined) {
        if (ta === undefined) return 1; // 没有达分时间的记录排在有时间的之后
        if (tb === undefined) return -1;
        if (ta !== tb) return ta - tb;
      }
    }
    return a.index - b.index; // 稳定兜底：绝不依赖随机 id
  });

  let lastScore = null;
  let lastRank = 0;
  return indexed.map(({ p }, i) => {
    const r = p.score === lastScore ? lastRank : i + 1;
    lastScore = p.score;
    lastRank = r;
    // position 是排序后的序号（1 起）；rank 是竞赛名次（并列会跳号）。
    // 并列组的成员 position 不同、rank 相同——档位归属只认 rank。
    return { ...p, rank: r, position: i + 1 };
  });
}

// 分页：名次是全局的，翻页不能重新从一算
export function page(ranked, pageNo, size) {
  const start = (pageNo - 1) * size;
  return ranked.slice(start, start + size);
}

// 刷新：实时刷新要有节流，每秒刷会拖垮服务端
export function shouldRefresh(lastAt, now, { minIntervalMs = 5000 } = {}) {
  return { refresh: now - lastAt >= minIntervalMs };
}

// 自己：要能定位自己排第几，只取当前页会找不到
export function self(ranked, id) {
  const hit = ranked.find((p) => p.id === id);
  return hit ? { rank: hit.rank, score: hit.score } : null;
}

// 按名次取领奖名单：取到某个名次，就把这一名上的所有人都算进去（并列全取）。
// 这一步本身没问题——同名次的人按同一个名次发奖。
export function playersAtRank(ranked, rankNo) {
  return ranked.filter((p) => p.rank === rankNo);
}

// 展示缓存的年龄（毫秒）；没有时间戳则视为未知。
export function snapshotAgeMs(snapshot, now) {
  const at = snapshot?.fetchedAt ?? snapshot?.updatedAt;
  return typeof at === "number" && Number.isFinite(at) ? now - at : null;
}

// 旧展示快照是否已超过榜单刷新间隔。结算不依赖这个判定去“等刷新”，
// 而是直接走 settleFromSources 当场重读。
export function isStaleSnapshot(snapshot, now, { maxAgeMs = BOARD_REFRESH_MS } = {}) {
  const age = snapshotAgeMs(snapshot, now);
  return age === null ? true : age > maxAgeMs;
}

// ── 奖励档位：一个名次只能落在一个奖励档里 ───────────────────────────────

// 标准赛季档位（已划清边界的正确配置示例）：区间都是按 rank 的闭区间，
// 相邻段首尾不共用名次（[1,1] / [2,2] / [3,3] / [4,10]），互不重叠。
export const DEFAULT_REWARD_TIERS = [
  { id: "champion", name: "冠军", minRank: 1, maxRank: 1, reward: { kind: "item", id: "season-crown", amount: 1 } },
  { id: "runner-up", name: "亚军", minRank: 2, maxRank: 2, reward: { kind: "item", id: "season-silver", amount: 1 } },
  { id: "third", name: "季军", minRank: 3, maxRank: 3, reward: { kind: "item", id: "season-bronze", amount: 1 } },
  { id: "top10", name: "十强", minRank: 4, maxRank: 10, reward: { kind: "currency", id: "season-coin", amount: 1000 } },
];

// 严格校验档位配置：区间合法、奖励齐全、段与段之间不得重叠。
// 钱的路径上，重叠配置（例如 [1,3] 与 [3,10] 同时在名次 3 命中）直接报错，
// 绝不能让一个名次被两个档各取一次——那正是并列第三多发两份的根因。
export function validateTiers(tiers) {
  if (!Array.isArray(tiers) || tiers.length === 0) throw new Error("奖励档位不能为空");
  const sorted = [...tiers].sort((a, b) => a.minRank - b.minRank || a.maxRank - b.maxRank);
  for (const t of sorted) {
    if (
      !Number.isInteger(t.minRank) ||
      !Number.isInteger(t.maxRank) ||
      t.minRank < 1 ||
      t.maxRank < t.minRank
    ) {
      throw new Error(`奖励档位 ${t.id ?? "?"} 的名次区间非法：[${t.minRank}, ${t.maxRank}]`);
    }
    if (t.reward === undefined || t.reward === null) {
      throw new Error(`奖励档位 ${t.id ?? "?"} 缺少 reward`);
    }
  }
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    if (cur.minRank <= prev.maxRank) {
      throw new Error(
        `奖励档位重叠：${prev.id}([${prev.minRank},${prev.maxRank}]) 与 ${cur.id}([${cur.minRank},${cur.maxRank}]) ` +
          `在名次 ${cur.minRank} 上同时命中；一个名次只能落在一个奖励档里，请把边界划清`,
      );
    }
  }
  return sorted;
}

// 名次 → 唯一档位。配置经 validateTiers/normalizeTiers 保证不重叠，
// 所以至多命中一个；落在所有段之外返回 null（不发奖）。
export function tierForRank(rankNo, tiers) {
  for (const t of tiers) {
    if (rankNo >= t.minRank && rankNo <= t.maxRank) return t;
  }
  return null;
}

// 把旧的（可能重叠/边界含糊的）档位配置归一成互不重叠的段。
// 边界归属规则必须明确且只有一条：
//   boundary: "better"（默认）——冲突名次归名次更靠前的档（高位档），
//     例如旧配置 [1,3] 前三档 与 [3,10] 第三名起 在名次 3 冲突，
//     则名次 3（含并列整组）归前三档，后段收窄为 [4,10]；
//   boundary: "worse"——冲突名次归更靠后的档，前段收窄。
// 每次边界裁决都记入 resolutions，结算结果里可审计。
export function normalizeTiers(tiers, { boundary = "better" } = {}) {
  if (boundary !== "better" && boundary !== "worse") {
    throw new Error(`未知边界归属规则：${boundary}（只支持 better / worse）`);
  }
  const sorted = [...tiers].sort((a, b) => a.minRank - b.minRank || a.maxRank - b.maxRank);
  const normalized = [];
  const resolutions = [];
  for (const raw of sorted) {
    const seg = { ...raw };
    const prev = normalized[normalized.length - 1];
    if (prev && seg.minRank <= prev.maxRank) {
      const overlapStart = seg.minRank;
      const overlapEnd = Math.min(prev.maxRank, seg.maxRank);
      if (boundary === "better") {
        resolutions.push({
          rankRange: [overlapStart, overlapEnd],
          disputedTier: seg.id,
          ownerTier: prev.id,
          rule: "boundary-rank-to-better-tier",
        });
        seg.minRank = prev.maxRank + 1; // 后段让开冲突名次
      } else {
        resolutions.push({
          rankRange: [overlapStart, overlapEnd],
          disputedTier: prev.id,
          ownerTier: seg.id,
          rule: "boundary-rank-to-worse-tier",
        });
        prev.maxRank = seg.minRank - 1; // 前段让开冲突名次
      }
    }
    if (seg.minRank <= seg.maxRank) normalized.push(seg);
  }
  return { tiers: normalized, resolutions };
}

// 并列组跨档位边界时的归属判定（规则的可测入口）：
// 一组玩家 rank 相同（尽管 position 可能跨过段边界），整组按共享名次
// 唯一归属一个档，绝不按排序序号把同一名次的人拆到两个档。
export function attributeTieGroup(group, tiers) {
  if (!Array.isArray(group) || group.length === 0) throw new Error("并列组不能为空");
  const ranks = new Set(group.map((p) => p.rank));
  if (ranks.size !== 1) throw new Error("attributeTieGroup 只接受同一名次的一组玩家");
  const rankNo = group[0].rank;
  const tier = tierForRank(rankNo, validateTiers(tiers));
  return {
    rank: rankNo,
    tierId: tier?.id ?? null,
    playerIds: group.map((p) => p.id),
    rule: "shared-rank-whole-group",
  };
}

// 发奖计划（纯函数）：rank 输出 + 已划清边界的档位 → 每人恰好一条条目。
// 先按名次分组、每个名次唯一确定档位，再展开到该名次上的所有人。
export function planRewardEntries(ranked, tiers, season) {
  const valid = validateTiers(tiers);
  const groups = new Map(); // rank -> 该名次的玩家（保持榜单顺序）
  for (const p of ranked) {
    if (!groups.has(p.rank)) groups.set(p.rank, []);
    groups.get(p.rank).push(p);
  }
  const entries = [];
  const rankAssignments = [];
  for (const [rankNo, players] of groups) {
    const tier = tierForRank(rankNo, valid);
    rankAssignments.push({ rank: rankNo, tierId: tier?.id ?? null, playerCount: players.length });
    if (!tier) continue; // 名次在所有档位之外：不发奖
    for (const p of players) {
      entries.push({
        season: String(season),
        playerId: p.id,
        rank: rankNo,
        position: p.position,
        tierId: tier.id,
        reward: tier.reward,
      });
    }
  }
  return { entries, rankAssignments };
}

// ── 结算时机：当场实时数据，不碰五分钟缓存快照 ───────────────────────────

// 读取一个数据源：支持数组、返回数组的函数、或带 getRows() 的源对象。
function readSource(src) {
  if (src == null) return [];
  if (Array.isArray(src)) return src;
  if (typeof src === "function") return src();
  if (typeof src.getRows === "function") return src.getRows();
  if (Array.isArray(src.rows)) return src.rows;
  return [];
}

// 合并缓存源与数据库排行榜表两个源（两边刷新节奏不同，各有一部分数据）：
// 同一玩家按 updatedAt 取最新记录；时间相同或缺失时以数据库表为准
// （结算的系统记录）。合并的是“当场读到的两份最新数据”，不是展示缓存快照。
export function mergeScoreSources(cacheRows = [], dbRows = []) {
  const merged = new Map();
  const consider = (row, source) => {
    if (!row || row.id == null) return;
    const candidate = { ...row, source: row.source ?? source };
    const prev = merged.get(row.id);
    if (!prev) {
      merged.set(row.id, candidate);
      return;
    }
    const prevAt = typeof prev.updatedAt === "number" ? prev.updatedAt : -Infinity;
    const nextAt = typeof candidate.updatedAt === "number" ? candidate.updatedAt : -Infinity;
    if (nextAt > prevAt || (nextAt === prevAt && source === "db")) {
      merged.set(row.id, candidate);
    }
  };
  for (const row of cacheRows) consider(row, "cache");
  for (const row of dbRows) consider(row, "db");
  return [...merged.values()];
}

// 结算时刻当场重读两个源并合并（异步读取也兼容）。
export async function loadLivePlayers({ cache, db } = {}) {
  const [cacheRows, dbRows] = await Promise.all([
    Promise.resolve(readSource(cache)),
    Promise.resolve(readSource(db)),
  ]);
  return mergeScoreSources(cacheRows, dbRows);
}

// 纯结算管线：当场玩家数据 → 实时名次（含同分时间次级排序）→
// 档位边界归一 + 唯一名次归属 → 发奖计划。
export function settleSeason({ season, players, tiers, nowMs = Date.now(), boundary = "better" }) {
  const { tiers: resolvedTiers, resolutions } = normalizeTiers(tiers, { boundary });
  const ranked = rank(players);
  const plan = planRewardEntries(ranked, resolvedTiers, season);
  return {
    season: String(season),
    computedAt: nowMs,
    dataBasis: "live", // 明确标记：名次是结算当场现算的，不是 5 分钟缓存
    boardRefreshMs: BOARD_REFRESH_MS,
    boundaryRule: boundary,
    tierResolutions: resolutions,
    tiers: resolvedTiers,
    ranked,
    ...plan,
    stats: {
      players: players.length,
      ranks: plan.rankAssignments.length,
      entries: plan.entries.length,
      tiedRankGroups: plan.rankAssignments.filter((a) => a.playerCount > 1).length,
    },
  };
}

// 时钟触发的结算入口：每次都从缓存 + DB 两个源现读、合并、现算。
export async function settleFromSources({ season, cache, db, tiers, nowMs = Date.now(), boundary = "better" }) {
  const players = await loadLivePlayers({ cache, db });
  return settleSeason({ season, players, tiers, nowMs, boundary });
}

// ── 奖励发放：幂等键 = 赛季 + 玩家 ───────────────────────────────────────

// 幂等键由赛季和玩家组成：同一赛季同一玩家永远是同一个键。
// 灰度期间新旧版本同时跑、重试可能落到任意实例，大家必须共用这套键规则
// 和同一份去重账本（生产是发奖记录表上的唯一索引 (season, player_id)
// 或接口侧幂等表），不能靠某个进程的内存状态。
export function idempotencyKey(season, playerId) {
  return `${String(season)}:${String(playerId)}`;
}

// 共享发奖账本的自检替身（Map 实现，接口与真实存储一致）。
// claim 是“占位”：同键已有记录就返回已存在记录，不重复占位。
export function createIssueStore() {
  const records = new Map();
  return {
    claim(key, record = {}) {
      const existing = records.get(key);
      if (existing) return { claimed: false, record: existing };
      const next = { status: "in-flight", attempts: 0, ...record, key };
      records.set(key, next);
      return { claimed: true, record: next };
    },
    markDone(key, patch = {}) {
      const rec = records.get(key);
      if (!rec) return null;
      Object.assign(rec, { status: "done", ...patch });
      return rec;
    },
    get(key) {
      return records.get(key) ?? null;
    },
    has(key) {
      return records.has(key);
    },
    size() {
      return records.size;
    },
    entries() {
      return [...records.values()];
    },
  };
}

// 批量发奖接口的自检替身，模拟真实接口的两个关键行为：
//  1. 每行必须带 idempotencyKey，服务端按 key 去重——同一批超时重试时，
//     即使第一次请求已提交（响应丢失），重复键也不会二次入账；
//  2. 可注入故障：fault='timeout-before-commit'（超时且未入账）或
//     'timeout-after-commit'（已入账但响应超时，最危险的重试场景），
//     faultTimes 控制前多少次调用出故障。
export function createRewardApi({ fault = null, faultTimes = 0 } = {}) {
  const issued = new Map(); // key -> 已入账行
  let callCount = 0;
  let faultsLeft = faultTimes;
  return {
    get calls() {
      return callCount;
    },
    issuedCount() {
      return issued.size;
    },
    issuedKeys() {
      return [...issued.keys()];
    },
    async sendBatch(lines) {
      callCount += 1;
      const shouldFault = faultsLeft > 0;
      if (shouldFault) faultsLeft -= 1;
      if (shouldFault && fault === "timeout-before-commit") {
        const err = new Error("batch reward api timeout (before commit)");
        err.code = "ETIMEDOUT";
        throw err;
      }
      for (const line of lines) {
        if (!line.idempotencyKey) throw new Error("发奖请求缺少 idempotencyKey");
        if (!issued.has(line.idempotencyKey)) issued.set(line.idempotencyKey, { ...line });
      }
      if (shouldFault && fault === "timeout-after-commit") {
        const err = new Error("batch reward api timeout (after commit)");
        err.code = "ETIMEDOUT";
        throw err;
      }
      return lines.map((l) => ({ idempotencyKey: l.idempotencyKey, playerId: l.playerId, status: "issued" }));
    },
  };
}

const RETRYABLE_CODES = new Set(["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "EPIPE"]);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 批量发放：结算条目（含 season/playerId/reward）→ 带幂等键的请求行；
// 已在共享账本里确认 done 的 (赛季,玩家) 直接跳过、不再调接口；
// 其余先占位再调批量接口，超时/网络错误按“同一批、同一组键”重试。
// 重试不会换键，接口侧与账本侧双重去重，因此重试/灰度切流都不会多发。
export async function issueBatch(entries, {
  api,
  store = createIssueStore(),
  maxAttempts = 3,
  retryDelayMs = 0,
  now = () => Date.now(),
} = {}) {
  if (!api || typeof api.sendBatch !== "function") {
    throw new Error("issueBatch 需要注入带 sendBatch 的发奖接口");
  }
  const lines = [];
  const skipped = [];
  for (const e of entries) {
    const season = String(e.season);
    const key = e.idempotencyKey ?? idempotencyKey(season, e.playerId);
    const done = store.get(key);
    if (done && done.status === "done") {
      skipped.push({ season, playerId: e.playerId, key, reason: "already-issued" });
      continue;
    }
    store.claim(key, { season, playerId: e.playerId, reward: e.reward, startedAt: now() });
    lines.push({ ...e, season, idempotencyKey: key });
  }
  if (lines.length === 0) {
    return { ok: true, issued: [], skipped, attempts: 0, store };
  }

  const issued = [];
  let lastError = null;
  let attemptsUsed = 0;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attemptsUsed = attempt;
    try {
      const results = await api.sendBatch(lines);
      for (const r of results) {
        store.markDone(r.idempotencyKey, { finishedAt: now(), apiResult: r });
        issued.push({ season: lines.find((l) => l.idempotencyKey === r.idempotencyKey)?.season, playerId: r.playerId, key: r.idempotencyKey, status: "issued" });
      }
      return { ok: true, issued, skipped, attempts: attemptsUsed, store };
    } catch (err) {
      lastError = err;
      for (const l of lines) {
        const rec = store.get(l.idempotencyKey);
        if (rec) rec.attempts += 1;
      }
      const retryable = err?.code ? RETRYABLE_CODES.has(err.code) : true;
      if (attempt < maxAttempts && retryable) {
        if (retryDelayMs > 0) await delay(retryDelayMs);
        continue;
      }
      break;
    }
  }
  // 重试耗尽：键保留 in-flight，下次结算/人工补偿仍用同一键，不会另发一份。
  return {
    ok: false,
    issued,
    skipped,
    attempts: attemptsUsed,
    error: lastError?.message ?? String(lastError),
    code: lastError?.code ?? null,
    store,
  };
}

// 端到端主流程（事故修复后的结算链）：
// 当场数据（或直接给 players）→ 实时名次与同分时间序 → 唯一档归属 →
// 带赛季+玩家幂等键的批量发放。四个修复点都在这一条链上，
// 只修发奖接口而不修名次计算，拿到的仍可能是错档/旧榜的奖励。
export async function runSeasonSettlement({
  season,
  tiers = DEFAULT_REWARD_TIERS,
  cache,
  db,
  players,
  api,
  store,
  nowMs = Date.now(),
  boundary = "better",
  issueOptions = {},
} = {}) {
  const settlement = players
    ? settleSeason({ season, players, tiers, nowMs, boundary })
    : await settleFromSources({ season, cache, db, tiers, nowMs, boundary });
  const issuance = api ? await issueBatch(settlement.entries, { api, store, now: () => nowMs, ...issueOptions }) : null;
  return { settlement, issuance };
}
