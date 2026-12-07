
// 抽卡：概率累计、保底、稀有度、重复转化
export function draw(state, pools, rand = Math.random) {
  const r = rand();
  let acc = 0;
  for (const p of pools) {
    acc += p.weight;
    if (r < acc) return { rarity: p.rarity, pity: state.pity ?? 0 };
  }
  return { rarity: pools[pools.length - 1].rarity };
}

// 保底：连续多少次没出稀有就必出，计数由规则定出
export function pity(state, pulled, { threshold = 90 } = {}) {
  const n = (state.pity ?? 0) + 1;
  if (pulled === "rare" || n >= threshold) return { pity: 0, forced: n >= threshold && pulled !== "rare" };
  return { pity: n, forced: false };
}

// 重复：抽到已有的要转成碎片，不能白白浪费
export function duplicate(owned, rarity, { shards = 10 } = {}) {
  return owned.includes(rarity) ? { convert: true, shards } : { convert: false };
}

// 概率公示：权重之和必须等于一，否则实际概率和公示对不上
export function valid(pools) {
  const sum = pools.reduce((a, p) => a + p.weight, 0);
  return { ok: Math.abs(sum - 1) < 1e-9, sum };
}
