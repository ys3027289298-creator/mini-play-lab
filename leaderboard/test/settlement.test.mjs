
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rank,
  playersAtRank,
  isStaleSnapshot,
  validateTiers,
  normalizeTiers,
  tierForRank,
  attributeTieGroup,
  planRewardEntries,
  settleSeason,
  settleFromSources,
  mergeScoreSources,
  loadLivePlayers,
  idempotencyKey,
  createIssueStore,
  createRewardApi,
  issueBatch,
  runSeasonSettlement,
  DEFAULT_REWARD_TIERS,
} from "../src/leaderboard.mjs";

// 事故数据集：p3/p4 同以 80 分并列第三（竞赛名次 3,3，下一名跳到 5）。
// p4 更早达到 80 分（achievedAt 更小），尽管输入顺序在 p3 之后。
const incidentPlayers = [
  { id: "p1", score: 100, achievedAt: 1000, updatedAt: 1000 },
  { id: "p2", score: 90, achievedAt: 2000, updatedAt: 1000 },
  { id: "p3", score: 80, achievedAt: 3000, updatedAt: 1000 },
  { id: "p4", score: 80, achievedAt: 2500, updatedAt: 1000 },
  { id: "p5", score: 70, achievedAt: 4000, updatedAt: 1000 },
];

// ── 修复三：同分次级排序用“达到分数的时间”，不用随机编号 ─────────────────

test("同分按达分时间升序，时间依据优先于玩家编号", () => {
  const r = rank([
    { id: "aaa", score: 80, achievedAt: 2000 }, // 编号小但达分晚
    { id: "zzz", score: 80, achievedAt: 1000 }, // 编号大但达分早
  ]);
  assert.equal(r[0].id, "zzz");
  assert.equal(r[1].id, "aaa");
  assert.equal(r[0].rank, r[1].rank, 1); // 并列名次不变
});

test("没有达分时间时按输入顺序稳定兜底，不看随机 id", () => {
  const r = rank([{ id: "zzz", score: 5 }, { id: "aaa", score: 5 }]);
  assert.equal(r[0].id, "zzz");
  assert.equal(r[1].id, "aaa");
});

test("事故数据：并列第三有确定顺序，名次为 1,2,3,3,5", () => {
  const r = rank(incidentPlayers);
  assert.deepEqual(
    r.map((p) => [p.id, p.rank]),
    [
      ["p1", 1],
      ["p2", 2],
      ["p4", 3], // 更早达到 80
      ["p3", 3],
      ["p5", 5], // 并列占用两个位置，名次跳过 4
    ],
  );
  assert.deepEqual(r.map((p) => p.position), [1, 2, 3, 4, 5]);
});

test("取第三名名单会把并列的两个人都取出来", () => {
  const r = rank(incidentPlayers);
  assert.deepEqual(playersAtRank(r, 3).map((p) => p.id).sort(), ["p3", "p4"]);
});

// ── 修复一：一个名次只能落在一个奖励档里 ────────────────────────────────

test("默认档位下每个名次唯一命中一个档，段外不发奖", () => {
  assert.equal(tierForRank(1, DEFAULT_REWARD_TIERS).id, "champion");
  assert.equal(tierForRank(3, DEFAULT_REWARD_TIERS).id, "third");
  assert.equal(tierForRank(5, DEFAULT_REWARD_TIERS).id, "top10");
  assert.equal(tierForRank(11, DEFAULT_REWARD_TIERS), null);
});

test("重叠档位配置被严格校验拒绝（旧事故配置 [1,3] 与 [3,10]）", () => {
  const legacy = [
    { id: "front3", minRank: 1, maxRank: 3, reward: { id: "pack-a" } },
    { id: "from3", minRank: 3, maxRank: 10, reward: { id: "pack-b" } },
  ];
  assert.throws(() => validateTiers(legacy), /奖励档位重叠/);
  const ranked = rank(incidentPlayers);
  assert.throws(() => planRewardEntries(ranked, legacy, "S1"), /奖励档位重叠/);
});

test("normalizeTiers 按明确边界规则归一：冲突名次归高位档并留裁决记录", () => {
  const legacy = [
    { id: "front3", minRank: 1, maxRank: 3, reward: { id: "pack-a" } },
    { id: "from3", minRank: 3, maxRank: 10, reward: { id: "pack-b" } },
  ];
  const { tiers, resolutions } = normalizeTiers(legacy, { boundary: "better" });
  assert.equal(resolutions.length, 1);
  assert.deepEqual(resolutions[0].rankRange, [3, 3]);
  assert.equal(resolutions[0].ownerTier, "front3");
  assert.equal(resolutions[0].rule, "boundary-rank-to-better-tier");
  assert.doesNotThrow(() => validateTiers(tiers));
  assert.deepEqual(tiers.map((t) => [t.id, t.minRank, t.maxRank]), [
    ["front3", 1, 3],
    ["from3", 4, 10],
  ]);
});

test("并列组跨序号边界时整组按共享名次归属同一档，不被拆散", () => {
  const tiers = [
    { id: "front3", minRank: 1, maxRank: 3, reward: { id: "pack-a" } },
    { id: "top10", minRank: 4, maxRank: 10, reward: { id: "pack-b" } },
  ];
  const ranked = rank(incidentPlayers); // 并列第三占 position 3、4，正好跨 3|4 边界
  const group = playersAtRank(ranked, 3);
  const attr = attributeTieGroup(group, tiers);
  assert.equal(attr.tierId, "front3");
  assert.deepEqual(attr.playerIds, ["p4", "p3"]); // 时间序
  assert.equal(attr.rule, "shared-rank-whole-group");
});

test("结算计划每人恰好一条：并列第三同档同奖，且无任何玩家重复", () => {
  const tiers = [
    { id: "front3", minRank: 1, maxRank: 3, reward: { id: "pack-a" } },
    { id: "top10", minRank: 4, maxRank: 10, reward: { id: "pack-b" } },
  ];
  const s = settleSeason({ season: "S1", players: incidentPlayers, tiers });
  assert.equal(s.dataBasis, "live");
  assert.equal(s.stats.entries, 5);
  assert.equal(s.stats.tiedRankGroups, 1);
  const playerIds = s.entries.map((e) => e.playerId);
  assert.deepEqual([...playerIds].sort(), ["p1", "p2", "p3", "p4", "p5"]);
  // 两个并列第三都归 front3（名次 3 在 [1,3] 内），拿同一份奖
  for (const id of ["p3", "p4"]) {
    const e = s.entries.find((x) => x.playerId === id);
    assert.equal(e.rank, 3);
    assert.equal(e.tierId, "front3");
    assert.equal(e.reward.id, "pack-a");
  }
  // 第五名（竞赛名次 5）落入后段
  assert.equal(s.entries.find((e) => e.playerId === "p5").tierId, "top10");
});

test("默认档位下并列第三各拿季军档奖励——并列本身正确，重复来自档位重叠", () => {
  const s = settleSeason({ season: "S1", players: incidentPlayers, tiers: DEFAULT_REWARD_TIERS });
  const third = s.entries.filter((e) => e.tierId === "third");
  assert.deepEqual(third.map((e) => e.playerId).sort(), ["p3", "p4"]);
  assert.equal(third.length, 2); // 同名次同奖励，不是多发
  assert.equal(new Set(s.entries.map((e) => `${e.season}:${e.playerId}`)).size, 5);
});

test("旧重叠档位直接进结算也会被边界规则归一，不会重复发奖", () => {
  const legacy = [
    { id: "front3", minRank: 1, maxRank: 3, reward: { id: "pack-a" } },
    { id: "from3", minRank: 3, maxRank: 10, reward: { id: "pack-b" } },
  ];
  const s = settleSeason({ season: "S1", players: incidentPlayers, tiers: legacy });
  assert.equal(s.tierResolutions.length, 1);
  assert.equal(s.entries.length, 5);
  assert.equal(new Set(s.entries.map((e) => e.playerId)).size, 5);
  assert.equal(s.entries.find((e) => e.playerId === "p3").tierId, "front3");
  assert.equal(s.entries.find((e) => e.playerId === "p4").tierId, "front3");
});

// ── 修复二：结算用当场实时数据，不用五分钟缓存 ──────────────────────────

test("合并缓存与数据库表：同一玩家取 updatedAt 最新，两边的人都不丢", () => {
  const cacheRows = [
    { id: "p3", score: 80, updatedAt: 1000 },
    { id: "cache-only", score: 10, updatedAt: 1000 },
  ];
  const dbRows = [
    { id: "p3", score: 95, updatedAt: 5000 }, // DB 表更新
    { id: "db-only", score: 20, updatedAt: 5000 },
  ];
  const merged = mergeScoreSources(cacheRows, dbRows);
  const byId = Object.fromEntries(merged.map((p) => [p.id, p]));
  assert.equal(byId.p3.score, 95);
  assert.equal(byId.p3.source, "db");
  assert.equal(byId["cache-only"].score, 10);
  assert.equal(byId["db-only"].score, 20);
});

test("结算读当场合并数据：缓存里 p4 还是 70，DB 已更新到 80，并列第三成立", async () => {
  // 五分钟前的展示缓存快照（旧榜）：p4=70，无并列
  const staleCache = incidentPlayers.map((p) => ({ ...p, score: p.id === "p4" ? 70 : p.score, updatedAt: 1000 }));
  // 数据库排行榜表（另一刷新节奏）：p4 已打到 80，p5 到 70
  const dbRows = [
    { id: "p4", score: 80, achievedAt: 2500, updatedAt: 5000 },
    { id: "p5", score: 70, achievedAt: 4000, updatedAt: 5000 },
  ];
  // 反证：只用缓存算出来的名次没有并列第三
  const cachedRanked = rank(staleCache);
  assert.deepEqual(playersAtRank(cachedRanked, 3).map((p) => p.id), ["p3"]);

  const s = await settleFromSources({
    season: "S1",
    cache: staleCache,
    db: dbRows,
    tiers: [
      { id: "front3", minRank: 1, maxRank: 3, reward: { id: "pack-a" } },
      { id: "top10", minRank: 4, maxRank: 10, reward: { id: "pack-b" } },
    ],
    nowMs: 6 * 60000,
  });
  assert.equal(s.dataBasis, "live");
  assert.deepEqual(s.ranked.filter((p) => p.rank === 3).map((p) => p.id).sort(), ["p3", "p4"]);
  assert.equal(s.stats.entries, 5);
});

test("数据源支持数组、读取函数和 getRows 对象", async () => {
  const players = await loadLivePlayers({
    cache: () => [{ id: "a", score: 1, updatedAt: 1 }],
    db: { getRows: () => [{ id: "b", score: 2, updatedAt: 2 }] },
  });
  assert.deepEqual(players.map((p) => p.id).sort(), ["a", "b"]);
});

test("快照新鲜度判定以五分钟刷新间隔为界", () => {
  assert.equal(isStaleSnapshot({ fetchedAt: 0 }, 6 * 60000 + 1000), true);
  assert.equal(isStaleSnapshot({ fetchedAt: 0 }, 60000), false);
  assert.equal(isStaleSnapshot({}, 1000), true);
});

// ── 修复四：发放幂等键 = 赛季 + 玩家，重试/灰度不重复发 ─────────────────

test("幂等键由赛季和玩家组成且稳定", () => {
  assert.equal(idempotencyKey("S1", "p3"), "S1:p3");
  assert.equal(idempotencyKey("S1", "p3"), idempotencyKey("S1", "p3"));
  assert.notEqual(idempotencyKey("S1", "p3"), idempotencyKey("S2", "p3"));
  assert.notEqual(idempotencyKey("S1", "p3"), idempotencyKey("S1", "p4"));
});

const issueEntries = [
  { season: "S2026", playerId: "u1", reward: { id: "r1" } },
  { season: "S2026", playerId: "u2", reward: { id: "r2" } },
  { season: "S2026", playerId: "u3", reward: { id: "r3" } },
];

test("批量发放成功：每人一个赛季+玩家键，账本全部 done", async () => {
  const api = createRewardApi();
  const store = createIssueStore();
  const r = await issueBatch(issueEntries, { api, store });
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 1);
  assert.equal(r.issued.length, 3);
  assert.equal(store.size(), 3);
  assert.equal(api.issuedCount(), 3);
  assert.deepEqual(
    api.issuedKeys().sort(),
    issueEntries.map((e) => idempotencyKey(e.season, e.playerId)).sort(),
  );
});

test("接口超时但未入账：同键重试一次后成功，不丢不重", async () => {
  const api = createRewardApi({ fault: "timeout-before-commit", faultTimes: 1 });
  const r = await issueBatch(issueEntries, { api, store: createIssueStore() });
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 2);
  assert.equal(api.calls, 2);
  assert.equal(api.issuedCount(), 3); // 第一次没入账，第二次整批入账
});

test("接口已提交但响应超时：重试靠服务端按键去重，仍只发一份", async () => {
  const api = createRewardApi({ fault: "timeout-after-commit", faultTimes: 1 });
  const store = createIssueStore();
  const r = await issueBatch(issueEntries, { api, store });
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 2);
  assert.equal(api.calls, 2);
  assert.equal(api.issuedCount(), 3); // 服务端按幂等键去重
  assert.equal(store.size(), 3);
  assert.ok(store.entries().every((rec) => rec.status === "done"));
});

test("重试耗尽：返回失败且键保留 in-flight，不会换键另发", async () => {
  const api = createRewardApi({ fault: "timeout-before-commit", faultTimes: 10 });
  const store = createIssueStore();
  const r = await issueBatch(issueEntries, { api, store, maxAttempts: 2 });
  assert.equal(r.ok, false);
  assert.equal(r.attempts, 2);
  assert.equal(r.code, "ETIMEDOUT");
  assert.equal(api.issuedCount(), 0);
  assert.equal(store.size(), 3);
  const rec = store.get("S2026:u1");
  assert.equal(rec.status, "in-flight");
  assert.equal(rec.attempts, 2);
});

test("灰度/重试落到另一实例：共享账本确认 done 后整批跳过，接口不再调用", async () => {
  const store = createIssueStore(); // 新旧版本实例共用的发奖记录（生产是共享表）
  const api = createRewardApi({ fault: "timeout-after-commit", faultTimes: 1 });

  // 新逻辑第一次发放：提交后超时，同键重试成功
  const first = await issueBatch(issueEntries, { api, store });
  assert.equal(first.ok, true);
  assert.equal(api.issuedCount(), 3);
  assert.equal(api.calls, 2);

  // 超时重试/灰度切到另一个版本实例，拿着同一批再发一次
  const redelivery = await issueBatch(issueEntries, { api, store });
  assert.equal(redelivery.ok, true);
  assert.equal(redelivery.issued.length, 0);
  assert.equal(redelivery.skipped.length, 3);
  assert.equal(redelivery.skipped[0].reason, "already-issued");
  assert.equal(api.calls, 2); // 账本命中 done，不再调批量接口
  assert.equal(api.issuedCount(), 3); // 全链路始终只有三份
});

test("缺少接口注入时明确报错", async () => {
  await assert.rejects(() => issueBatch([], {}), /sendBatch/);
});

// ── 端到端：四个修复串在同一条结算链上 ───────────────────────────────────

test("runSeasonSettlement：当场数据→实时名次→唯一档→幂等发放，全程无重复", async () => {
  const cacheRows = incidentPlayers.map((p) => ({
    ...p,
    score: p.id === "p4" ? 70 : p.score,
    updatedAt: 1000,
  }));
  const dbRows = [{ id: "p4", score: 80, achievedAt: 2500, updatedAt: 5000 }];
  const tiers = [
    { id: "front3", minRank: 1, maxRank: 3, reward: { kind: "item", id: "pack-a" } },
    { id: "top10", minRank: 4, maxRank: 10, reward: { kind: "currency", id: "coin", amount: 100 } },
  ];
  const api = createRewardApi({ fault: "timeout-after-commit", faultTimes: 1 });
  const store = createIssueStore();

  const out = await runSeasonSettlement({
    season: "S1",
    cache: cacheRows,
    db: dbRows,
    tiers,
    api,
    store,
    nowMs: 1700000000000,
  });

  const { settlement, issuance } = out;
  assert.equal(settlement.dataBasis, "live");
  assert.deepEqual(settlement.ranked.filter((p) => p.rank === 3).map((p) => p.id).sort(), ["p3", "p4"]);
  assert.equal(settlement.entries.length, 5);
  assert.equal(issuance.ok, true);
  assert.equal(issuance.attempts, 2); // 经历一次超时重试
  assert.equal(api.issuedCount(), 5);
  // 每个 (赛季,玩家) 一个幂等键、一份奖励
  const keys = settlement.entries.map((e) => idempotencyKey(e.season, e.playerId));
  assert.equal(new Set(keys).size, 5);
  assert.deepEqual(api.issuedKeys().sort(), keys.sort());
  assert.equal(store.size(), 5);
});

test("runSeasonSettlement 只算名次不发放时 issuance 为 null", async () => {
  const out = await runSeasonSettlement({ season: "S1", players: incidentPlayers });
  assert.equal(out.issuance, null);
  assert.equal(out.settlement.stats.entries, 5);
});
