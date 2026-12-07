
// 奖励邮件：附件、有效期、领取、批量
export function claim(mail, now) {
  if (mail.claimed) return { ok: false, reason: "claimed" };
  if (mail.expiresAt && now > mail.expiresAt) return { ok: false, reason: "expired" };
  return { ok: true, items: mail.items ?? [] };
}

// 有效期：过期邮件要能清理，但不能在用户还没看之前就删
export function expired(mails, now, { keepDays = 7 } = {}) {
  const cutoff = now - keepDays * 86400000;
  return mails.filter((m) => m.expiresAt && m.expiresAt < cutoff);
}

// 批量：一键领取要跳过已领和过期的，不能整体失败
export function claimAll(mails, now) {
  const got = [];
  const skipped = [];
  for (const m of mails) {
    const r = claim(m, now);
    if (r.ok) got.push(...r.items);
    else skipped.push({ id: m.id, reason: r.reason });
  }
  return { got, skipped };
}

// 容量：邮箱有上限，满了要拒收新邮件并提示
export function canReceive(count, { max = 100 } = {}) {
  return { ok: count < max, max, count };
}
