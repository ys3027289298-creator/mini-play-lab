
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
