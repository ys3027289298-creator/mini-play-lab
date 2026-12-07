
// 服务端账号级体力：计时起点不再放在客户端，由服务端在体力首次跌破上限时写入。
// 账号表持有 { value, originMs }：满体力时 originMs 为 null，计时器停；
// 未满时 originMs 是恢复计时起点。多端读同一份状态，不再各自跑计时器。

const MINUTE_MS = 60000;

// 新建账号：满体力，没有计时起点
export function openAccount(max) {
  return { value: max, originMs: null };
}

// 服务端结算：只按整分钟恢复，不足一分钟的部分留在起点里顺延，取整不丢时间
export function settle(account, max, now, perMin = 1) {
  if (account.originMs == null) {
    return { account: { ...account }, capped: true, gain: 0 };
  }
  const gain = Math.floor((now - account.originMs) / MINUTE_MS) * perMin;
  const next = Math.min(max, account.value + gain);
  // 到达上限：计时器停，起点清空，恢复被截断的部分直接丢弃
  if (next >= max) return { account: { value: max, originMs: null }, capped: true, gain };
  // 没到上限：保留原起点，亚分钟余量继续累计，下一分钟照样跳
  return { account: { ...account, value: next }, capped: false, gain };
}

// 消耗：起点只在「上一次的值等于上限」时写入，之后每次扣都沿用，避免反复重置
export function spend(account, cost, now, perMin = 1) {
  if (account.value < cost) {
    const short = cost - account.value;
    return { ok: false, reason: "not_enough", short, waitMs: Math.ceil((short / perMin) * MINUTE_MS) };
  }
  const value = account.value - cost;
  const originMs = account.originMs == null ? now : account.originMs;
  return { ok: true, account: { value, originMs } };
}

// 给客户端的视图：服务端按整分钟返回，ttlMs 与恢复间隔对齐，客户端按它决定下次拉取
export function view(account, max, now, perMin = 1) {
  const s = settle(account, max, now, perMin);
  let ttlMs;
  if (s.account.originMs == null) {
    ttlMs = null; // 已满：不会再变，无需定时刷新
  } else {
    const nextAt = s.account.originMs + (Math.floor((now - s.account.originMs) / MINUTE_MS) + 1) * MINUTE_MS;
    ttlMs = nextAt - now;
  }
  return { value: s.account.value, capped: s.capped, originMs: s.account.originMs, ttlMs };
}

// 客户端本地插值：只渲染，不写状态。分钟内数字保持服务端给的值，跨分钟才 +1
export function tickAt(syncedValue, syncedAt, now, perMin = 1) {
  return syncedValue + Math.floor((now - syncedAt) / MINUTE_MS) * perMin;
}

// 维护补发：维护期间计时本来就停着，维护结束后把这段时间补一段，超过封顶的丢弃。
// 封顶按单次维护的典型时长定，一次补满等于把维护变成福利。
export function makeup(account, max, downtimeMs, now, { capMs = 4 * 60 * MINUTE_MS, perMin = 1 } = {}) {
  const creditedMs = Math.min(downtimeMs, capMs);
  const discardedMs = Math.max(0, downtimeMs - capMs);
  const gain = Math.floor(creditedMs / MINUTE_MS) * perMin;
  const value = Math.min(max, account.value + gain);
  // 补发后仍未满：维护耗掉的时间已经折进恢复量，起点挪到维护结束时刻重新计时
  const originMs = value >= max ? null : now;
  return { account: { value, originMs }, gain, creditedMs, discardedMs, capped: value >= max };
}
