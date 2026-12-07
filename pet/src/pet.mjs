
// 宠物：喂养、成长、饥饿、收益
export function feed(pet, item, now) {
  const gain = item.nutrition ?? 10;
  return { ...pet, hunger: Math.min(100, (pet.hunger ?? 0) + gain), fedAt: now };
}

// 饥饿：随时间下降，下降速率由活动强度定出
export function hunger(pet, now, perHour = 5) {
  const hours = (now - (pet.fedAt ?? now)) / 3600000;
  return { value: Math.max(0, Math.round((pet.hunger ?? 0) - hours * perHour)) };
}

// 成长：经验达到阈值就升阶，阶数有上限
export function grow(pet, exp, cap = 5) {
  let stage = pet.stage ?? 1, cur = (pet.exp ?? 0) + exp;
  while (stage < cap && cur >= need(stage)) { cur -= need(stage); stage += 1; }
  return { stage, exp: stage >= cap ? 0 : cur };
}

export function need(stage, base = 100) {
  return base * stage;
}

// 收益：收益和阶数成正比，饥饿为零时不产出
export function yieldOf(pet, base = 10) {
  const h = pet.hunger ?? 0;
  if (h <= 0) return { value: 0 };
  return { value: Math.round(base * (pet.stage ?? 1) * (h / 100)) };
}
