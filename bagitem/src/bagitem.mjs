
// 背包：格子、堆叠、溢出、整理
export function add(bag, item, { capacity = 50, stack = 99 } = {}) {
  const slot = bag.find((s) => s.id === item.id && s.count < stack);
  if (slot) {
    const room = stack - slot.count;
    const put = Math.min(room, item.count);
    const rest = item.count - put;
    const next = bag.map((s) => (s === slot ? { ...s, count: s.count + put } : s));
    return rest > 0 ? add(next, { ...item, count: rest }, { capacity, stack }) : { ok: true, bag: next, left: 0 };
  }
  if (bag.length >= capacity) return { ok: false, reason: "full", left: item.count };
  return { ok: true, bag: [...bag, { id: item.id, count: item.count }], left: 0 };
}

// 移除：数量不足要整笔拒绝，不能部分扣
export function remove(bag, id, count) {
  const total = bag.filter((s) => s.id === id).reduce((a, s) => a + s.count, 0);
  if (total < count) return { ok: false, reason: "not_enough", total };
  let left = count;
  const next = bag.map((s) => {
    if (s.id !== id || left <= 0) return s;
    const take = Math.min(left, s.count);
    left -= take;
    return { ...s, count: s.count - take };
  }).filter((s) => s.count > 0);
  return { ok: true, bag: next };
}

// 整理：合并同类再按编号排序，空位补到容量
export function tidy(bag, { capacity = 50 } = {}) {
  const m = new Map();
  for (const s of bag) m.set(s.id, (m.get(s.id) ?? 0) + s.count);
  const merged = [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([id, count]) => ({ id, count }));
  return { slots: merged, empty: Math.max(0, capacity - merged.length) };
}
