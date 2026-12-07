
// 排行榜：排序、并列、分页、刷新
export function rank(players) {
  const sorted = [...players].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  let lastScore = null;
  let lastRank = 0;
  return sorted.map((p, i) => {
    // 同分要并列，下一个人的名次要跳过被占用的位置
    const r = p.score === lastScore ? lastRank : i + 1;
    lastScore = p.score;
    lastRank = r;
    return { ...p, rank: r };
  });
}

// 分页：名次是全局的，翻页不能重新从一算
export function page(ranked, pageNo, size) {
  const start = (pageNo - 1) * size;
  return ranked.slice(start, start + size);
}

// 刷新：实时刷新要有节流，每秒刷会拖垮服务端
export function shouldRefresh(lastAt, now, { minIntervalMs = 5000 } = {}) {
  return { refresh: now - lastAt >= minIntervalMs };
}

// 自己：要能定位自己排第几，只取当前页会找不到
export function self(ranked, id) {
  const hit = ranked.find((p) => p.id === id);
  return hit ? { rank: hit.rank, score: hit.score } : null;
}
