
// 反作弊：行为特征、阈值、封禁、申诉
export function suspicion(signals) {
  const w = { speed: 0.4, accuracy: 0.3, pattern: 0.2, device: 0.1 };
  let score = 0;
  for (const [k, v] of Object.entries(signals ?? {})) score += (w[k] ?? 0) * v;
  return { score: Math.min(1, Math.max(0, score)) };
}

// 阈值：超过阈值要处理，阈值由误判的代价定出，宁可漏也不要错杀
export function verdict(score, { ban = 0.85, watch = 0.6 } = {}) {
  if (score >= ban) return { action: "ban" };
  if (score >= watch) return { action: "watch" };
  return { action: "none" };
}

// 封禁：封禁要有期限和理由，永久封禁只给明确的作弊
export function ban(user, reason, { days = 7 } = {}) {
  return { userId: user.id, reason, until: days > 0 ? days * 86400000 : null, permanent: days <= 0 };
}

// 申诉：有申诉的要能复核，复核期间不能继续封新账号
export function review(appeals, { maxOpen = 20 } = {}) {
  const open = (appeals ?? []).filter((a) => a.status === "open").length;
  return { canAccept: open < maxOpen, open, maxOpen };
}
