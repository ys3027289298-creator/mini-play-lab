
// 货币：多币种、兑换、流水、防负数
export function transfer(wallet, from, to, amount) {
  if (amount <= 0) return { ok: false, reason: "bad_amount" };
  if ((wallet[from] ?? 0) < amount) return { ok: false, reason: "not_enough" };
  return { ok: true, wallet: { ...wallet, [from]: wallet[from] - amount, [to]: (wallet[to] ?? 0) + amount } };
}

// 汇率：兑换要按整数算，小数余额不能凭空出现也不能消失
export function exchange(amount, rate) {
  const out = Math.floor(amount * rate);
  return { out, used: Math.ceil(out / rate), lost: amount - Math.ceil(out / rate) };
}

// 流水：每一笔都要有唯一编号，重复的编号说明有重复入账
export function duplicate(records, id) {
  return { duplicate: (records ?? []).some((r) => r.id === id) };
}

// 负数：余额不能为负，任何扣减路径都要先检查
export function safe(wallet) {
  const bad = Object.entries(wallet).filter(([, v]) => v < 0).map(([k]) => k);
  return { ok: bad.length === 0, bad };
}
