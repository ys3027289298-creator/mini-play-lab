# achievement

`node --test` 跑自检。

## 口径绑定

成就定义必须带 `scope` 字段，取值 `cumulative`（跨赛季累计不清零）或 `season`（当赛季有效，结算后清零）。
说明文案只由 `describe(ach)` 从该字段生成，客户端不写自由文本；缺 `scope` 的定义直接渲染失败。
`audit(achs)` 全量扫描定义，报两类问题：`scope_unbound`（没绑口径）、`scope_mismatch`（旧文案声称的口径与字段相反）。

## 赛季结算

`rolloverSeason` 把结算和清理收在一个入口，先结算后清零，顺序在函数内写死。
清理任务先过 `canClear`：未结算时拒绝清理，避免结算读到零。累计口径进度不受赛季切换影响。

## 补发

`planBackfill` 只预演不写数据，按成就编号过滤、按批次大小算出批次数和影响面（总记录数、人数、分成就明细）。
`runBackfill` 按预演清单分批执行，执行时逐条复核资格，重跑同一批全部跳过，保证幂等。
