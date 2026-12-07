
// 经验：曲线、升级、等级上限、衰减
export function need(level, base = 100, growth = 1.5) {
  return Math.round(base * growth ** (level - 1));
}

// 升级：一次给的经验可能连升多级，要循环扣
export function levelUp(level, current, gain, cap = 99) {
  let lv = level, exp = current + gain, ups = 0;
  while (lv < cap && exp >= need(lv)) { exp -= need(lv); lv += 1; ups += 1; }
  if (lv >= cap) exp = 0;
  return { level: lv, exp, ups };
}

// 衰减：等级差超过一定范围经验打折，比例由等级差定出
export function decay(myLevel, targetLevel, exp, threshold = 5) {
  const gap = targetLevel - myLevel;
  if (gap > threshold) return { exp: Math.round(exp * 0.1), decayed: true };
  return { exp, decayed: false };
}

// 进度：当前经验除以升级所需，这个量在零到一之间
export function progress(level, current) {
  return { ratio: Math.round((current / need(level)) * 1000) / 1000 };
}
