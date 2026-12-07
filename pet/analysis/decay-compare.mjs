#!/usr/bin/env node
// 一次性分析脚本：复算“按小时扣 vs 按天扣”的精度与计算量。
// 用法：node pet/analysis/decay-compare.mjs [--json]
// 从 pet 目录运行：node analysis/decay-compare.mjs
import { compareDeductionModes, renderComparisonMarkdown } from '../src/decay-compare.mjs';

const asJson = process.argv.includes('--json');
const result = compareDeductionModes({ days: 7, pets: 10000, horizonDays: 30 });

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(renderComparisonMarkdown(result));
  console.log('\n=== 关键结论 ===');
  console.log(`精确基准 7 天产出: ${result.truth.totalYield}（${result.truth.segments} 个喂养窗口，最低饱食 ${result.truth.minHunger}）`);
  console.log(`按小时扣 7 天产出: ${result.hourly.totalYield}（误差 ${result.hourly.accuracy.absError} / ${result.hourly.accuracy.relErrorPct}%）`);
  console.log(`按天扣整包120(对齐08点) 7 天产出: ${result.dailyLump.totalYield}（误差 ${result.dailyLump.accuracy.relErrorPct}%，最低饱食 ${result.dailyLump.minHunger}，保底违反=${result.dailyLump.floorViolated}）`);
  console.log(`按天扣整包120(00点相位) 7 天产出: ${result.dailyMidnight.totalYield}（误差 ${result.dailyMidnight.accuracy.relErrorPct}%，最低饱食 ${result.dailyMidnight.minHunger}）`);
  console.log(`按天扣校准70 7 天产出: ${result.dailyCalib.totalYield}（误差 ${result.dailyCalib.accuracy.relErrorPct}%，最低饱食 ${result.dailyCalib.minHunger}）`);
  console.log(`计算量(1万宠/30天): 小时扣 ${result.hourly.opsForPets30d.decayTicks.toLocaleString()} 次衰减 / ${result.hourly.opsForPets30d.settlementRows.toLocaleString()} 条结算;`);
  console.log(`                    天扣 ${result.dailyLump.opsForPets30d.decayTicks.toLocaleString()} 次衰减 / ${result.dailyLump.opsForPets30d.settlementRows.toLocaleString()} 条结算;`);
  console.log(`                    喂养窗口分段 ${result.eventSegment.opsForPets30d.settlementRows.toLocaleString()} 条结算（精确）。`);
}
