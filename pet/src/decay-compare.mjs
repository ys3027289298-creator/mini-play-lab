
// 衰减粒度对比：按小时扣 vs 按天扣（精度 + 计算量）。
//
// 场景固定为事故中的真实喂养节奏：一天两次（08:00、22:00），
// 相邻喂养间隔 14h / 10h，每次喂养饱食度回到 100；
// 正确速率 r = (100-30)/14 = 5/小时（由保底 30 反推）。
//
// 三种口径：
//   exact        喂窗口线性积分（settle.mjs 的基准，也是上线实现）
//   hourly       每小时扣一步 r=5，整点按扣减后饱食度做当小时结算（整数取整）
//   dailyLump    每天扣一次整包 r*24=120，每天结算一次（朴素“按天扣”任务）
//   dailyCalib   每天扣一次校准整包 70（按 14h 空窗所需总量近似成“天”速率）
//
// 所有数字由纯函数算出，便于测试与复跑。

import { HOUR_MS } from './pet.mjs';
import { settleRange } from './settle.mjs';

export const CANONICAL = {
  days: 7,
  base: 10,
  stage: 1,
  rate: 5,
  floor: 30,
  full: 100,
  morningHour: 0,   // 相对区间起点（第 0 天 08:00）
  eveningHour: 14,  // 当天 22:00
  dayHours: 24,
};

// 构造标准时间表：区间 [0, days*24) 小时，起点就是第一次喂养（08:00）。
export function canonicalSchedule({ days = CANONICAL.days } = {}) {
  const feedHours = [];
  for (let d = 0; d < days; d += 1) {
    feedHours.push(24 * d);        // 第 d 天 08:00
    feedHours.push(24 * d + 14);   // 第 d 天 22:00
  }
  const endHour = days * 24;      // 第 days 天 08:00（端点，半开排除）
  return { days, startHour: 0, endHour, feedHours };
}

// 基准：喂养窗口精确积分。
export function groundTruth(sched, cfg = CANONICAL) {
  const range = settleRange({
    playerId: 'compare',
    from: 0,
    to: sched.endHour * HOUR_MS,
    stateAtFrom: cfg.full,
    feeds: sched.feedHours
      .filter((h) => h > sched.startHour && h < sched.endHour)
      .map((h) => ({ at: h * HOUR_MS, hungerAfter: cfg.full })),
    base: cfg.base,
    stage: cfg.stage,
    perHour: cfg.rate,
  });
  const minHunger = Math.min(...range.segments.map((s) => s.endHunger));
  return {
    totalYield: range.total,
    totalRaw: range.totalRaw,
    segmentCount: range.segments.length,
    minHunger,
    segments: range.segments,
  };
}

// 按小时扣：逐小时状态机。
// 约定（写死以便复现）：整点先处理该点喂养（重置 100），随后扣本小时一步，
// 当小时产出按“扣减后”的整点饱食度用 yieldOf 同款公式并整数取整。
export function simulateHourly(sched, cfg = CANONICAL) {
  const feedSet = new Set(sched.feedHours);
  let hunger = cfg.full; // 起点 0 时刻已有一次喂养
  let totalRounded = 0;
  let totalRaw = 0;
  let maxBoundaryError = 0; // 与连续轨迹在整点的偏差
  let maxBlockRepError = 0; // 用小时末值代表整小时，相对小时中点连续值的最大偏差
  let minHunger = cfg.full;

  for (let k = 0; k < sched.endHour; k += 1) {
    if (feedSet.has(k) && k !== sched.startHour) hunger = cfg.full;
    const beforeDecay = hunger;
    hunger = Math.max(0, hunger - cfg.rate);
    minHunger = Math.min(minHunger, hunger);

    // 连续轨迹在本小时中点的值（本小时起点饱食 = beforeDecay）
    const midExact = Math.max(0, beforeDecay - cfg.rate * 0.5);
    maxBlockRepError = Math.max(maxBlockRepError, Math.abs(hunger - midExact));

    // 整点边界上，步进值与连续线性值一致（速率本身是整数且每小时一步）
    const exactAtEnd = Math.max(0, beforeDecay - cfg.rate);
    maxBoundaryError = Math.max(maxBoundaryError, Math.abs(hunger - exactAtEnd));

    const raw = (cfg.base * cfg.stage * hunger) / 100;
    totalRaw += raw;
    totalRounded += Math.round(raw);
  }

  return {
    mode: 'hourly',
    ticksPerPet: sched.endHour,
    settlementsPerPet: sched.endHour,
    totalYield: totalRounded,
    totalRaw: round2(totalRaw),
    maxBoundaryError,
    maxBlockRepError: round2(maxBlockRepError),
    minHunger: round2(minHunger),
  };
}

// 按天扣：逐小时微步推进，但衰减只在每个 24h 块结束时一次性扣整包 lump，
// 每天结算一次（用扣减后的日末饱食度按全天 24h 积分口径计产）。
// phase: 'at-start-feed' 日块与 08:00 喂养对齐；'midnight' 日块对齐自然日 00:00
// （把整个时间表平移，使 00:00 落在距上次 22:00 喂养 2 小时处）。
export function simulateDaily(sched, cfg = CANONICAL, { lump = cfg.rate * 24, phase = 'at-start-feed' } = {}) {
  // 构造带相位的小时轴：phase=midnight 时，把喂养时刻平移到自然时钟：
  // 原相对轴 0 = 08:00；令新轴 k=0 对应原轴 -8h（即自然日 00:00）。
  const offset = phase === 'midnight' ? -8 : 0; // 新轴小时 = 原轴小时 + offset
  const endNew = sched.endHour + offset;
  const feedNew = sched.feedHours.map((h) => h + offset);
  const feedSet = new Set(feedNew);

  let hunger = cfg.full;
  // 初始状态：新轴起点若在某次喂养之后，按连续轨迹物化（midnight 时为 22:00 喂养后 2h）
  if (phase === 'midnight') {
    hunger = Math.max(0, cfg.full - cfg.rate * 2); // 22:00→00:00 两小时
  }

  let totalYield = 0;
  let ticks = 0;
  let settlements = 0;
  let minHunger = cfg.full;

  // 以 24h 为日块遍历（块边界对齐新轴 0,24,...）
  const dayBlocks = Math.ceil(endNew / 24);
  for (let d = 0; d < dayBlocks; d += 1) {
    const blockStart = d * 24;
    const blockEnd = Math.min((d + 1) * 24, endNew);
    if (blockEnd <= blockStart) continue;

    // 块内逐小时处理喂养事件（喂养即时重置饱食），衰减不在小时级发生
    for (let k = blockStart; k < blockEnd; k += 1) {
      if (feedSet.has(k)) hunger = cfg.full;
      minHunger = Math.min(minHunger, hunger);
    }

    // 日末一次性扣整包
    hunger = Math.max(0, hunger - lump);
    ticks += 1;
    minHunger = Math.min(minHunger, hunger);

    // 每天结算一次：以日末扣减后的饱食度为代表，按块时长折算产出
    const blockHours = (blockEnd - blockStart);
    const rawDay = (cfg.base * cfg.stage * hunger) / 100 * blockHours;
    totalYield += Math.round(rawDay);
    settlements += 1;
  }

  return {
    mode: `daily${lump === cfg.rate * 24 ? 'Lump' : 'Calib'}`,
    phase,
    lump,
    ticksPerPet: ticks,
    settlementsPerPet: settlements,
    totalYield,
    minHunger: round2(minHunger),
    floorViolated: minHunger < cfg.floor,
  };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

// 汇总精度与计算量对比。pets 用于把单宠物操作量放大到运营规模（默认 1 万只，30 天）。
export function compareDeductionModes({ days = 7, pets = 10000, horizonDays = 30 } = {}) {
  const sched = canonicalSchedule({ days });
  const truth = groundTruth(sched);
  const hourly = simulateHourly(sched);
  const dailyLump = simulateDaily(sched, CANONICAL, { lump: CANONICAL.rate * 24, phase: 'at-start-feed' });
  const dailyMidnight = simulateDaily(sched, CANONICAL, { lump: CANONICAL.rate * 24, phase: 'midnight' });
  const dailyCalib = simulateDaily(sched, CANONICAL, { lump: 70, phase: 'at-start-feed' });

  const err = (got) => ({
    yield: got.totalYield,
    absError: Math.abs(got.totalYield - truth.totalYield),
    relErrorPct: round2((Math.abs(got.totalYield - truth.totalYield) / truth.totalYield) * 100),
  });

  const per30d = (perWeek) => Math.round((perWeek / days) * horizonDays);
  const scale = (n) => n * pets;

  return {
    scenario: {
      days,
      pets,
      horizonDays,
      feedsPerDay: 2,
      gapHours: '14 / 10',
      ratePerHour: CANONICAL.rate,
      floor: CANONICAL.floor,
      base: CANONICAL.base,
      stage: CANONICAL.stage,
      weekHours: sched.endHour,
    },
    truth: { totalYield: truth.totalYield, totalRaw: truth.totalRaw, segments: truth.segmentCount, minHunger: truth.minHunger },
    hourly: {
      ...hourly,
      accuracy: err(hourly),
      ticksPerPet30d: per30d(hourly.ticksPerPet),
      settlementRowsPerPet30d: per30d(hourly.settlementsPerPet),
      opsForPets30d: {
        decayTicks: scale(per30d(hourly.ticksPerPet)),
        settlementRows: scale(per30d(hourly.settlementsPerPet)),
      },
    },
    dailyLump: {
      ...dailyLump,
      accuracy: err(dailyLump),
      ticksPerPet30d: per30d(dailyLump.ticksPerPet),
      settlementRowsPerPet30d: per30d(dailyLump.settlementsPerPet),
      opsForPets30d: {
        decayTicks: scale(per30d(dailyLump.ticksPerPet)),
        settlementRows: scale(per30d(dailyLump.settlementsPerPet)),
      },
    },
    dailyMidnight: {
      ...dailyMidnight,
      accuracy: err(dailyMidnight),
      ticksPerPet30d: per30d(dailyMidnight.ticksPerPet),
      settlementRowsPerPet30d: per30d(dailyMidnight.settlementsPerPet),
    },
    dailyCalib: {
      ...dailyCalib,
      accuracy: err(dailyCalib),
      ticksPerPet30d: per30d(dailyCalib.ticksPerPet),
      settlementRowsPerPet30d: per30d(dailyCalib.settlementsPerPet),
    },
    eventSegment: {
      mode: 'feed-window-integral',
      segmentsPerPetWeek: truth.segmentCount,
      segmentsPerPet30d: Math.round((truth.segmentCount / days) * horizonDays),
      totalYield: truth.totalYield,
      exact: true,
      opsForPets30d: {
        settlementRows: scale(Math.round((truth.segmentCount / days) * horizonDays)),
      },
    },
  };
}

// 渲染 Markdown 表格（供分析脚本与文档使用）。
export function renderComparisonMarkdown(r) {
  const lines = [];
  lines.push('## 按小时扣 vs 按天扣：精度与计算量（7 天标准喂养节奏）');
  lines.push('');
  lines.push(`场景：${r.scenario.feedsPerDay} 喂/天，间隔 ${r.scenario.gapHours} 小时，速率 ${r.scenario.ratePerHour}/小时（由保底 ${r.scenario.floor} 反推），base=${r.scenario.base}，stage=${r.scenario.stage}，区间 ${r.scenario.weekHours}h。`);
  lines.push('');
  lines.push('### 精度（7 天总产出，基准为喂养窗口精确积分）');
  lines.push('');
  lines.push('| 口径 | 7天产出 | 绝对误差 | 相对误差 | 最低饱食 | 违反保底30 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | --- |');
  lines.push(`| 精确基准（喂养窗口积分） | ${r.truth.totalYield} | 0 | 0% | ${r.truth.minHunger} | 否 |`);
  lines.push(`| 按小时扣（每小时一步+整点结算取整） | ${r.hourly.totalYield} | ${r.hourly.accuracy.absError} | ${r.hourly.accuracy.relErrorPct}% | ${r.hourly.minHunger} | 否 |`);
  lines.push(`| 按天扣·整包120（与08点对齐） | ${r.dailyLump.totalYield} | ${r.dailyLump.accuracy.absError} | ${r.dailyLump.accuracy.relErrorPct}% | ${r.dailyLump.minHunger} | ${r.dailyLump.floorViolated ? '是' : '否'} |`);
  lines.push(`| 按天扣·整包120（自然日00点相位） | ${r.dailyMidnight.totalYield} | ${r.dailyMidnight.accuracy.absError} | ${r.dailyMidnight.accuracy.relErrorPct}% | ${r.dailyMidnight.minHunger} | ${r.dailyMidnight.floorViolated ? '是' : '否'} |`);
  lines.push(`| 按天扣·校准整包70 | ${r.dailyCalib.totalYield} | ${r.dailyCalib.accuracy.absError} | ${r.dailyCalib.accuracy.relErrorPct}% | ${r.dailyCalib.minHunger} | ${r.dailyCalib.floorViolated ? '是' : '否'} |`);
  lines.push('');
  lines.push('### 计算量（单宠物 / 30 天；运营规模按 10,000 只放大）');
  lines.push('');
  lines.push('| 口径 | 衰减次数/宠/周 | 结算条数/宠/周 | 衰减次数/宠/30天 | 结算条数/宠/30天 | 1万宠衰减运算/30天 | 1万宠结算流水/30天 |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  lines.push(`| 按小时扣 | ${r.hourly.ticksPerPet} | ${r.hourly.settlementsPerPet} | ${r.hourly.ticksPerPet30d} | ${r.hourly.settlementRowsPerPet30d} | ${r.hourly.opsForPets30d.decayTicks.toLocaleString()} | ${r.hourly.opsForPets30d.settlementRows.toLocaleString()} |`);
  lines.push(`| 按天扣 | ${r.dailyLump.ticksPerPet} | ${r.dailyLump.settlementsPerPet} | ${r.dailyLump.ticksPerPet30d} | ${r.dailyLump.settlementRowsPerPet30d} | ${r.dailyLump.opsForPets30d.decayTicks.toLocaleString()} | ${r.dailyLump.opsForPets30d.settlementRows.toLocaleString()} |`);
  lines.push(`| 喂养窗口分段（上线方案） | ${r.eventSegment.segmentsPerPetWeek} 段 | ${r.eventSegment.segmentsPerPetWeek} | — | ${r.eventSegment.segmentsPerPet30d} | — | ${r.eventSegment.opsForPets30d.settlementRows.toLocaleString()} |`);
  lines.push('');
  lines.push('### 轨迹误差（按小时扣）');
  lines.push('');
  lines.push(`- 整点边界上步进值与连续线性轨迹最大偏差：${r.hourly.maxBoundaryError}（速率为整数 5、每小时一步，边界完全吻合）。`);
  lines.push(`- 用“小时末值”代表整小时造成的中点代表误差最大：${r.hourly.maxBlockRepError}（= 速率/2 = 2.5 饱食度）。`);
  lines.push(`- 小时口径未取整原始产出 ${r.hourly.totalRaw}，与精确积分 ${r.truth.totalRaw} 的差来自端点采样；整数取整后 7 天合计 ${r.hourly.totalYield}。`);
  lines.push('');
  return lines.join('\n');
}
