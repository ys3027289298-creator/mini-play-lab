
// 成就：进度、解锁、链式、重复触发

// 累计口径只有两种：cumulative 跨赛季累计不清零，season 只算当赛季，结算后清零
// 这是规则和实现之间唯一的绑定字段：说明文案从它生成，结算也按它决定清不清
export const SCOPES = ["cumulative", "season"];

// 成就：进度、解锁、链式、重复触发
export function progress(ach, value) {
  const cur = Math.min(value, ach.target);
  return { current: cur, target: ach.target, done: cur >= ach.target, pct: cur / ach.target };
}

// 解锁：已解锁的不能重复解锁，否则会重复发奖
export function unlock(unlocked, id) {
  if (unlocked.includes(id)) return { ok: false, reason: "already", gained: 0 };
  return { ok: true, list: [...unlocked, id], gained: 1 };
}

// 链式：前置成就不满足时不能解锁后续
export function gate(ach, unlocked) {
  const missing = (ach.requires ?? []).filter((r) => !unlocked.includes(r));
  return { ok: missing.length === 0, missing };
}

// 批量：一次事件可能同时推进多个成就
export function applyAll(achs, state, event) {
  return achs.map((a) => {
    const p = progress(a, (state[a.id] ?? 0) + (event[a.kind] ?? 0));
    return { id: a.id, ...p };
  });
}

// 文案：只从 scope 字段生成，客户端不再各写各的自由文本
// 没有 scope 的定义直接渲染失败，逼着定义先把口径绑死，而不是上线后再靠人记
export function describe(ach) {
  if (!SCOPES.includes(ach.scope)) {
    throw new Error(`achievement ${ach.id} 缺少 scope 口径字段，无法生成说明文案`);
  }
  const head = ach.scope === "cumulative" ? "累计" : "单赛季";
  return `${head}${ach.label ?? ach.kind}达到${ach.target}${ach.unit ?? "次"}`;
}

// 老数据迁移用：历史文案是自由文本，只能靠关键词反推它声称的口径
// 反推结果只用于审计对账，不参与结算，避免靠猜文本决定怎么发奖
export function inferScopeFromText(text) {
  if (/累计|不限赛季|永久/.test(text)) return "cumulative";
  if (/赛季|本季|当季/.test(text)) return "season";
  return null;
}

// 审计：一次性扫全部定义，找两类对不上
// 1. scope_unbound：定义没绑口径，文案和实现各写各的
// 2. scope_mismatch：旧文案声称的口径和 scope 字段相反（文案写累计、实现按赛季算）
export function audit(achs) {
  const issues = [];
  for (const a of achs) {
    if (!SCOPES.includes(a.scope)) {
      issues.push({ id: a.id, kind: "scope_unbound", message: "缺少 scope 字段，规则与实现没有绑定" });
      continue;
    }
    if (a.text !== undefined) {
      const inferred = inferScopeFromText(a.text);
      if (inferred && inferred !== a.scope) {
        issues.push({
          id: a.id,
          kind: "scope_mismatch",
          text: a.text,
          defined: a.scope,
          inferred,
          canonical: describe(a),
        });
      }
    }
  }
  return { ok: issues.length === 0, issues };
}

// 清理任务的前置条件：没结算就清，结算任务读到的只能是零
// 两个零点定时器之间的顺序必须由这个显式依赖表达，不能靠启动延迟碰巧错开
export function canClear(seasonState) {
  return seasonState.settled === true
    ? { ok: true }
    : { ok: false, reason: "not_settled" };
}

// 赛季切换：结算和清理收在一个入口里，先结算后清零的顺序在函数内写死
// 累计口径的进度一条都不动，只清赛季口径；已解锁的不重复发奖
export function rolloverSeason(seasonState, achs, now) {
  if (seasonState.settled) return { ok: false, reason: "already_settled" };

  const grants = [];
  const seasonal = achs.filter((a) => a.scope === "season");
  const players = seasonState.players.map((p) => {
    const unlocked = [...p.unlocked];
    for (const a of seasonal) {
      if (!unlocked.includes(a.id) && (p.progress[a.id] ?? 0) >= a.target) {
        unlocked.push(a.id);
        grants.push({ player: p.id, achievement: a.id });
      }
    }
    // 清理：只保留累计口径的进度，赛季口径全部归零
    const kept = {};
    for (const [id, value] of Object.entries(p.progress)) {
      const a = achs.find((x) => x.id === id);
      if (a?.scope === "cumulative") kept[id] = value;
    }
    return { ...p, progress: kept, unlocked };
  });

  return {
    ok: true,
    settled: true,
    settledAt: now,
    season: seasonState.season,
    nextSeason: seasonState.season + 1,
    players,
    grants,
  };
}

// 补发预演：不动数据，先算影响面
// 只认累计口径、达标、且历史没发过的留痕记录；支持按成就编号过滤
// 批次大小由单次能处理的记录数定出，批次数随总量算出
export function planBackfill(history, achs, { batchSize = 500, achievementId } = {}) {
  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    return { ok: false, reason: "bad_batch_size" };
  }
  const eligible = history.filter((r) => {
    if (achievementId && r.achievementId !== achievementId) return false;
    const a = achs.find((x) => x.id === r.achievementId);
    return a?.scope === "cumulative" && !r.rewarded && r.value >= a.target;
  });

  const byAchievement = {};
  for (const r of eligible) {
    byAchievement[r.achievementId] = (byAchievement[r.achievementId] ?? 0) + 1;
  }
  return {
    ok: true,
    dryRun: true,
    total: eligible.length,
    affectedPlayers: new Set(eligible.map((r) => r.playerId)).size,
    byAchievement,
    batchSize,
    batches: Math.ceil(eligible.length / batchSize),
    plan: eligible.map((r) => r.id),
  };
}

// 补发执行：按预演清单跑指定批次，执行时逐条重新核对资格
// 预演之后定义可能变过，当时达标现在不达标的不能发；重跑同一批全部跳过，保证幂等
export function runBackfill(history, achs, plan, batchNo, now) {
  if (!Number.isInteger(batchNo) || batchNo < 0 || batchNo >= plan.batches) {
    return { ok: false, reason: "bad_batch", batches: plan.batches };
  }
  const start = batchNo * plan.batchSize;
  const ids = plan.plan.slice(start, start + plan.batchSize);

  const granted = [];
  const skipped = [];
  const records = history.map((r) => {
    if (!ids.includes(r.id)) return r;
    if (r.rewarded) {
      skipped.push({ id: r.id, reason: "already" });
      return r;
    }
    const a = achs.find((x) => x.id === r.achievementId);
    const qualified = a?.scope === "cumulative" && r.value >= a.target;
    if (!qualified) {
      skipped.push({ id: r.id, reason: "not_qualified" });
      return r;
    }
    granted.push({ id: r.id, playerId: r.playerId, achievementId: r.achievementId, season: r.season });
    return { ...r, rewarded: true, backfilledAt: now };
  });

  return {
    ok: true,
    batchNo,
    granted,
    skipped,
    records,
    done: start + ids.length >= plan.plan.length,
  };
}
