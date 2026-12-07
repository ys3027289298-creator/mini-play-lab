
// 收件箱：投递、已读、附件、过期
export function deliver(box, mail, cap = 50) {
  if (box.length >= cap) return { ok: false, reason: "full", oldest: box[0] };
  return { ok: true, box: [{ ...mail, read: false, at: mail.at ?? 0 }, ...box] };
}

// 已读：批量标记，不存在的跳过，不能报错中断
export function markRead(box, ids) {
  return { box: box.map((m) => (ids.includes(m.id) ? { ...m, read: true } : m)), skipped: ids.filter((i) => !box.some((m) => m.id === i)) };
}

// 附件：附件要单独领，领了才进背包，领的记录按邮件标识存
export function claim(mail, claimed) {
  if (claimed.includes(mail.id)) return { ok: false, reason: "already" };
  if (!mail.attachments?.length) return { ok: false, reason: "empty" };
  return { ok: true, items: mail.attachments, claimed: [...claimed, mail.id] };
}

// 过期：超过保留期要清掉，保留期由邮件的重要程度定出
export function expire(box, now, days = 30) {
  const cut = now - days * 86400000;
  return { keep: box.filter((m) => m.at >= cut), removed: box.filter((m) => m.at < cut).map((m) => m.id) };
}
