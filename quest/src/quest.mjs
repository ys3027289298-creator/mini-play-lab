
// 任务：接取、进度、完成、放弃
export function accept(state, quest) {
  if (state.active.includes(quest.id)) return { ok: false, reason: "already" };
  if ((quest.requires ?? []).some((r) => !state.done.includes(r))) return { ok: false, reason: "locked" };
  return { ok: true, active: [...state.active, quest.id] };
}

// 进度：只推进已接的任务，没接的不该悄悄累计
export function advance(state, kind, amount) {
  const next = {};
  for (const id of state.active) {
    const cur = state.progress?.[id] ?? 0;
    next[id] = cur + (state.kinds?.[id] === kind ? amount : 0);
  }
  return { progress: next };
}

// 完成：达到目标才能交，交完从进行中移除
export function complete(state, quest) {
  if (!state.active.includes(quest.id)) return { ok: false, reason: "not_active" };
  if ((state.progress?.[quest.id] ?? 0) < quest.target) return { ok: false, reason: "not_done" };
  return { ok: true, active: state.active.filter((i) => i !== quest.id), done: [...state.done, quest.id] };
}

// 放弃：放弃之后进度要清掉，再次接取从零开始
export function abandon(state, id) {
  return { active: state.active.filter((i) => i !== id), progress: { ...state.progress, [id]: 0 } };
}
