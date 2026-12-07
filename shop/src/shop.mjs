
// 商店：限购、刷新、价格、库存
export function canBuy(item, bought, { limit = 1 } = {}) {
  if (item.stock !== undefined && item.stock <= 0) return { ok: false, reason: "no_stock" };
  if ((bought ?? 0) >= limit) return { ok: false, reason: "over_limit" };
  return { ok: true, left: limit - (bought ?? 0) };
}

// 刷新：每日刷新按本地零点算，不能按服务器时间，否则用户对不上
export function nextRefresh(now, offsetMinutes = 0, { dayMs = 86400000 } = {}) {
  const local = now + offsetMinutes * 60000;
  const nextLocal = Math.floor(local / dayMs) * dayMs + dayMs;
  return { at: nextLocal - offsetMinutes * 60000 };
}

// 价格：折扣价要向上取整到整数，浮点折扣会出现小数价
export function price(base, discount) {
  if (!discount || discount <= 0) return { value: base };
  return { value: Math.ceil(base * (1 - Math.min(1, discount))) };
}

// 库存：购买成功要扣库存，扣到零之后不能超卖
export function take(stock, qty) {
  if (stock < qty) return { ok: false, reason: "not_enough", stock };
  return { ok: true, stock: stock - qty };
}
