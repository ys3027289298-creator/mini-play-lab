
// 体力：上限、恢复、消耗、溢出
export function cap(level, base = 100) {
  return base + level * 10;
}

// 恢复：按分钟恢复，恢复量等于经过分钟乘速率，超过上限的部分要丢弃
export function recover(current, max, from, now, perMin = 1) {
  const gain = Math.floor((now - from) / 60000) * perMin;
  return { value: Math.min(max, current + gain), capped: current + gain > max, gain };
}

// 消耗：不够就拒绝，拒绝时给出距离够还差多久
export function spend(current, need, max, perMin = 1) {
  if (current >= need) return { ok: true, value: current - need };
  const short = need - current;
  return { ok: false, waitMs: Math.ceil((short / perMin) * 60000), short };
}

// 溢出：满的时候恢复计时器要停，否则一消耗就白送
export function overflowed(current, max) {
  return { idle: current >= max };
}
