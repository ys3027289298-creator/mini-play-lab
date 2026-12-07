
// 段位池：段位一共十档
export const RANKS = 10;

// 匹配：段位差在范围内才可匹配
export function compatible(a, b, { maxGap = 2 } = {}) {
  const gap = Math.abs(a.rank - b.rank);
  return { ok: gap <= maxGap, gap };
}

// 上限比例：放宽的硬顶不能超过段位总数的某一比例，比例由新手保护期长度定出。
// 保护期是新手可能一直排队的时长，按每分钟放宽一档算，保护期内能拉开的最大差值就是硬顶。
// 再大就接近全服混排，所以比例本身也封顶在半池。
export function capRatio({ ranks = RANKS, protectionMin = 3, perMinute = 1, baseGap = 2, max = 0.5 } = {}) {
  return Math.min(max, (baseGap + protectionMin * perMinute) / ranks);
}

// 放宽：每多等一分钟放宽一档，到硬顶就停，不能一路放到全服混排
export function widen(waitMs, { baseGap = 2, perMinute = 1, ranks = RANKS, ratio = capRatio({ ranks, perMinute, baseGap }) } = {}) {
  const cap = Math.max(1, Math.min(ranks - 1, Math.floor(ranks * ratio + 1e-9)));
  return Math.min(cap, baseGap + Math.floor(waitMs / 60000) * perMinute);
}

// 战力缓存：战力从缓存读，缓存十分钟刷新一次，超过窗口的值不能再用
export function powerOf(id, cache, now, { ttlMs = 600000 } = {}) {
  const hit = cache?.[id];
  if (!hit) return { value: null, stale: false };
  const stale = now - hit.at > ttlMs;
  return { value: stale ? null : hit.value, stale };
}

// 队伍：按战力加权的段位，不是平均段位。
// 平均会被一个高段位拉平，带人队伍就掉进低端局；加权让高战力的人主导队伍分。
export function teamRank(members, { powers = {}, now = 0, ttlMs = 600000 } = {}) {
  if (!members.length) return null;
  // 缓存里没有可用战力时退回按平均段位算，权重不能为零
  const known = members.map((m) => powerOf(m.id, powers, now, { ttlMs }).value).filter((v) => v != null && v > 0);
  const fallback = known.length ? known.reduce((a, v) => a + v, 0) / known.length : 1;
  const weights = members.map((m) => {
    const v = powerOf(m.id, powers, now, { ttlMs }).value;
    return v != null && v > 0 ? v : fallback;
  });
  const total = weights.reduce((a, w) => a + w, 0);
  return members.reduce((a, m, i) => a + m.rank * weights[i], 0) / total;
}

// 机器人：强度跟着对局水平浮动，浮动的幅度由真实玩家的分布定出。
// 固定强度会在凌晨人少时碾压新手，跟着分布浮动才不会出现一边倒。
export function botStrength(players, { rand = Math.random, ranks = RANKS } = {}) {
  const list = (players ?? []).map((p) => p.rank).filter((r) => Number.isFinite(r));
  if (!list.length) return { rank: null, mean: null, spread: 0, range: null };
  const mean = list.reduce((a, r) => a + r, 0) / list.length;
  // 幅度取标准差：对局水平越集中，机器人越贴近均值
  const spread = Math.sqrt(list.reduce((a, r) => a + (r - mean) ** 2, 0) / list.length);
  const lo = Math.max(1, mean - spread);
  const hi = Math.min(ranks, mean + spread);
  return { rank: Math.round(lo + rand() * (hi - lo)), mean, spread, range: [lo, hi] };
}

// 超时：等太久要给个提示或者塞机器人，机器人强度由当前对局的真实玩家分布定出
export function timeout(waitMs, { maxWaitMs = 120000, lobby = null, rand = Math.random } = {}) {
  const over = waitMs > maxWaitMs;
  return { timeout: over, waitMs, bot: over && lobby ? botStrength(lobby, { rand }) : null };
}
