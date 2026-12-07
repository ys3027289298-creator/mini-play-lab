
// 公会：加入、职位、活跃、踢人
export function join(members, user, cap = 50) {
  if (members.length >= cap) return { ok: false, reason: "full" };
  if (members.some((m) => m.user === user)) return { ok: false, reason: "already" };
  return { ok: true, members: [...members, { user, rank: "member", active: 0 }] };
}

// 职位：会长只能有一个，转让要先把旧的降级
export function promote(members, user, rank) {
  const others = rank === "leader" ? members.map((m) => (m.rank === "leader" ? { ...m, rank: "elder" } : m)) : members;
  return { members: others.map((m) => (m.user === user ? { ...m, rank } : m)) };
}

// 活跃：活跃度按天累计，累计的窗口由赛季长度定出
export function active(members, user, delta) {
  return { members: members.map((m) => (m.user === user ? { ...m, active: (m.active ?? 0) + delta } : m)) };
}

// 踢人：不能踢会长，踢人要记录，记录里带原因
export function kick(members, user, reason) {
  const hit = members.find((m) => m.user === user);
  if (!hit) return { ok: false, reason: "not_found" };
  if (hit.rank === "leader") return { ok: false, reason: "is_leader" };
  return { ok: true, members: members.filter((m) => m.user !== user), log: { user, reason } };
}
