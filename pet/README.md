# pet

宠物系统：喂养、成长/阶数、饱食度衰减、收益结算、饥饿提示、历史产出报表。

`node --test` 跑自检（本目录 57 个用例；仓库根 `npm test` 跑全部模块 223 个用例）。

## 事故修复（版本更新后产出归零）

| # | 问题 | 修复 | 关键实现 / 测试 |
| --- | --- | --- | --- |
| 1 | 衰减速率被改成 50/小时，喂养后 2h 饱食扣零；一天两喂最长空窗 14h，产出全天为 0 | 速率由真实喂养节奏反推：`(100 − 保底30) / 14h = 5/小时`，与事故前速率一致；也可用 `rateFromFeedTimes()` 按真实喂养间隔定速 | `src/pet.mjs` `decayRatePerHour` / `rateFromFeedTimes`；`test/cadence.test.mjs` |
| 2 | 五阶封顶后经验条返回 0，显示成空条；溢出经验被丢弃 | 封顶判据 `stage >= cap` 时经验条返回 `{ full:true, ratio:1, text:'已满阶' }`；`grow` 上报 `capped/overflow`，溢出经验经 `applyExp` 转金币 | `expStatus` / `applyExp`；`test/stage-cap.test.mjs` |
| 3 | 结算按自然小时切窗，窗口中间喂养导致一段被算两次或漏算；重放边界不稳定 | 结算窗口按喂养时间戳切：边界 = 区间起终点 + 每次喂养戳；段内按线性饱食积分；稳定 key 幂等台账，同区间重放两次产出完全一致 | `src/settle.mjs`；`test/settle.test.mjs`、`test/service.test.mjs` |
| 4 | 饱食为 0 时无提示，玩家只看到收益停止 | `hungerNotice()` 依据饱食度值生成原因（含公式与当前值）和恢复方式（喂养）；`buildPanel()` 把提示带进面板接口 DTO | `hungerNotice` / `buildPanel`；`test/notice-panel.test.mjs` |

## 文件

- `src/pet.mjs` — 领域规则：喂养、饱食衰减（节奏定速）、阶数/经验封顶与溢出转化、瞬时收益、饥饿提示、面板 DTO。
- `src/settle.mjs` — 喂养窗口切分、段内积分结算、幂等台账、重放校验、按玩家报表与 CSV 导出。
- `src/service.mjs` — 服务层 + 内存数据库（`pets` / `feedLogs` / `ledger` / 水位），对应线上 DB 表、定时任务 `runCron`、面板接口 `panel`、报表 `report/exportCsv`。换真实 DB 时只替换存储，规则层不变。
- `src/decay-compare.mjs` — “按小时扣 vs 按天扣”的精度/计算量对比模型。
- `analysis/decay-compare.mjs` — 对比分析脚本，结果与结论见 [`DECAY_COMPARISON.md`](./DECAY_COMPARISON.md)。
- `test/` — `pet.test.mjs`（原有 11 个自检，保持兼容）+ `cadence` / `stage-cap` / `notice-panel` / `settle` / `service` / `decay-compare` 六组新自检。

## 核心公式

```
瞬时产出 = base × stage × hunger / 100
段产出   = base × stage / 100 × ∫ hunger(t) dt   （段内 hunger 线性下降，梯形平均）
衰减速率 = (满饱食 − 最低保底) / 最长喂养间隔      = (100 − 30) / 14 = 5 / 小时
```

## 验证

```bash
cd pet
node --test                                   # 57 passed
node analysis/decay-compare.mjs               # 小时扣 vs 天扣 精度/计算量
cd .. && npm test                             # 全仓 223 passed
```
