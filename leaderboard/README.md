# leaderboard

`node --test` 跑自检（根目录 `node --test` 会跑全部模块；`cd leaderboard && node --test` 只跑本模块）。

本模块覆盖赛季排行榜的四条口径，对应一次“并列第三被重复发奖”事故的完整修复链：

```
当场数据（缓存源 + DB 排行榜表）→ 实时名次（分数降序 + 达分时间次级排序）
→ 一个名次唯一归属一个奖励档 → 按名次展开并列所有人 → 带幂等键的批量发放
```

## 名次怎么算

- `rank(players)` 按 `score` 降序；同分采用竞赛排名（1224）：同名次同 `rank`，
  下一个不同分数的人名次跳过被并列占用的位置（两个第三之后是第五）。
- 同分的次级排序依据是**达到该分数的时间** `achievedAt`（epoch 毫秒，越早越前），
  不再用随机生成的玩家编号 `id` 排序——编号随机，按它排同分先后纯看运气。
  缺时间字段时按输入顺序稳定兜底；`rank` 输出额外带 `position`（排序序号，1 起），
  与 `rank`（竞赛名次）区分：并列组 `position` 不同、`rank` 相同。
- `playersAtRank(ranked, rank)` 按名次取领奖名单：取到某名次就把该名次上的
  所有人都算进去（并列全取），同名次按同一个名次发奖。

## 奖励档位：一个名次只能落在一个档里

- 档位 `tiers` 是按 `rank` 的闭区间段 `{ id, minRank, maxRank, reward }`。
- `validateTiers(tiers)` 严格校验：区间合法、奖励齐全、**段间不得重叠**。
  旧配置 `[1,3]`（前三档）与 `[3,10]`（第三名起）在名次 3 重叠，
  并列第三的两个人会被两个档各取一次——这就是多发两份的根因；钱的路径上
  重叠配置直接报错，不允许静默双发。
- `normalizeTiers(tiers, { boundary: "better" })` 给旧配置一条明确的边界归属规则：
  冲突名次归名次更靠前的档（`better`，默认；也可选 `worse`），后段/前段收窄，
  每次裁决记入 `resolutions` 可审计。
- `tierForRank(rank, tiers)` 返回该名次唯一命中的档（段外返回 `null` 不发奖）。
- `attributeTieGroup(group, tiers)` 处理并列组跨过档位边界的情形：整组按共享
  名次归属同一个档，绝不按 `position` 把同一名次的人拆到两个档。
- `planRewardEntries(ranked, tiers, season)` 先按名次分组、每个名次唯一定档，
  再展开成每人一条 `{ season, playerId, rank, tierId, reward }`，
  保证每人恰好一条、每个名次只命中一个档。
- `settleSeason(...)` 是纯结算管线（自动归一档位边界），返回 `ranked`、
  `entries`、`rankAssignments`、`tierResolutions` 与统计；结果带 `dataBasis: "live"`。

## 结算时机：用当场数据，不用五分钟缓存

- 展示榜单每 5 分钟刷新一次（`BOARD_REFRESH_MS`），结算由时钟触发，那一刻
  展示快照可能是旧的。结算路径不接收/不复用榜单快照。
- 线上榜单数据一半在缓存、一半在数据库排行榜表，两边刷新节奏不同。
  `loadLivePlayers({ cache, db })` 在结算时刻分别重读两个源（源可以是数组、
  返回数组的函数、或 `{ getRows() }` 对象），`mergeScoreSources` 按玩家合并：
  同一玩家取 `updatedAt` 最新的记录，时间相同/缺失时以 DB 表为准。
- `settleFromSources({ season, cache, db, tiers })` = 当场重读合并 + `settleSeason`。
- `isStaleSnapshot(snapshot, now)` / `snapshotAgeMs` 只用于展示侧新鲜度判定。

取舍：实时现算准，但要当场合并两个源并全量排序，比读缓存慢；赛季结算
一天只跑几次，用准确性换这点开销是值得的。反例是只修发奖接口的幂等、
不修名次计算——重试不会重复发了，但发出去的仍可能是旧榜/错档的奖励。

## 发放幂等：键由赛季和玩家组成

- `idempotencyKey(season, playerId)` = `` `${season}:${playerId}` ``：
  同一赛季同一玩家永远同一个键；不同赛季/玩家互不相同。
- `createIssueStore()` 是共享发奖账本的自检替身（生产对应发奖记录表上的
  唯一索引 `(season, player_id)` 或接口侧幂等表）。灰度期间新旧版本实例
  同时跑、重试可能落到任意实例，去重必须靠这份共享账本和统一键规则，
  不能靠进程内状态。
- `createRewardApi({ fault, faultTimes })` 模拟批量接口：每行带
  `idempotencyKey`，服务端按键去重；可注入 `timeout-before-commit`
  （超时未入账）或 `timeout-after-commit`（已提交但响应丢失）故障。
- `issueBatch(entries, { api, store, maxAttempts, retryDelayMs })`：
  已 `done` 的键直接跳过不再调接口；其余先占位，调批量接口，超时/网络
  错误按**同一批、同一组键**重试。接口侧与账本侧双重去重，
  超时重试和灰度切流都不会多发；重试耗尽时键保留 `in-flight`，
  后续补偿仍用同一键。
- `runSeasonSettlement(...)` 把整条链串起来：可直接给 `players`（纯管线）
  或给 `cache/db`（当场数据源），可选注入 `api/store` 完成发放，
  返回 `{ settlement, issuance }`。

## 自检

`test/leaderboard.test.mjs` 覆盖原有排序/并列/分页/节流/定位行为；
`test/settlement.test.mjs` 用事故数据集（两个并列第三、缓存与 DB 不一致、
提交后超时、灰度重复投递）覆盖上述四条口径与端到端链路。
