
// 匹配：段位差、等待放宽、队伍、超时
export function compatible(a, b, { maxGap = 2 } = {}) {
  return { ok: Math.abs(a.rank - b.rank) <= maxGap, gap: Math.abs(a.rank - b.rank) };
}

// 放宽：等待越久允许的段位差越大，否则高段位永远匹配不上
export function widen(waitMs, { baseGap = 2, perMinute = 1, cap = 8 } = {}) {
  return Math.min(cap, baseGap + Math.floor(waitMs / 60000) * perMinute);
}

// 队伍：队伍匹配要按队伍平均分，不能按队长的分
export function teamRank(members) {
  if (!members.length) return null;
  return members.reduce((a, m) => a + m.rank, 0) / members.length;
}

// 超时：等太久要给个提示或者安排机器人，不能无限等
export function timeout(waitMs, { maxWaitMs = 120000 } = {}) {
  return { timeout: waitMs > maxWaitMs, waitMs };
}
