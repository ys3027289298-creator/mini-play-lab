
// 体力：上限、恢复、消耗、溢出
export function regen(lastAt, now, { perMs = 300000, max = 100 } = {}) {
  const gained = Math.floor((now - lastAt) / perMs);
  return { gained, at: lastAt + gained * perMs };
}

// 应用：恢复不能超过上限，超出的部分直接丢弃不累计
export function apply(cur, gained, { max = 100 } = {}) {
  return { value: Math.min(max, cur + gained), overflow: Math.max(0, cur + gained - max) };
}

// 消耗：不够就不能开始，部分消耗是不允许的
export function spend(cur, cost) {
  if (cur < cost) return { ok: false, reason: "not_enough", cur, cost };
  return { ok: true, value: cur - cost };
}

// 溢出：满体力时再积累没有意义，计时器要停，否则一消耗就立刻回满
export function timerRunning(cur, max = 100) {
  return { running: cur < max };
}
