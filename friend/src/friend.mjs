
// 好友：申请、同意、上限、删除
export function request(list, from, to) {
  if (list.some((r) => r.from === from && r.to === to)) return { dup: true, list };
  if (list.some((r) => r.from === to && r.to === from)) return { mutual: true, list };
  return { dup: false, list: [...list, { from, to, at: 0 }] };
}

// 同意：双向都要加，只加一边等于单方面好友
export function accept(friends, req) {
  const add = (map, a, b) => ({ ...map, [a]: [...new Set([...(map[a] ?? []), b])] });
  return { friends: add(add(friends, req.from, req.to), req.to, req.from) };
}

// 上限：好友数有上限，达到上限不能再加，上限由社交规模定出
export function full(friends, user, cap = 200) {
  return { full: (friends[user] ?? []).length >= cap, count: (friends[user] ?? []).length };
}

// 删除：删除要双向，只删一边会有单向好友
export function remove(friends, a, b) {
  const del = (map, x, y) => ({ ...map, [x]: (map[x] ?? []).filter((z) => z !== y) });
  return { friends: del(del(friends, a, b), b, a) };
}
