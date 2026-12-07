
// 宠物：喂养、成长、饥饿、收益
//
// 事故复盘（版本更新后产出归零）：
// 1. 饱食度衰减速率被从 5/小时 误改成 50/小时，10 小时就扣到 0；
//    玩家一天喂两次、最长间隔 14 小时，中间必然出现饱食度 0 → 产出全零。
//    正确速率不由拍脑袋定，而由实际喂养节奏反推：让两次喂养之间的
//    最低饱食度不低于底线 MIN_SATIETY_FLOOR(=30)。
// 2. 五阶封顶后经验条返回 0，看起来像空条；封顶判据是 stage >= cap，
//    此时经验条应显示“满”，溢出经验转为资源（见 applyExp）。
// 3. 结算窗口按喂养时间戳切分（见 settle.mjs），不再按自然小时切。
// 4. 饱食度为 0 时给出原因 + 恢复方式的提示（见 hungerNotice/buildPanel）。

export const HOUR_MS = 3600_000;

// 饱食度区间与运营参数
export const FULL_HUNGER = 100;
export const MIN_SATIETY_FLOOR = 30; // 两次喂养之间允许的最低饱食度
export const FEEDS_PER_DAY = 2;       // 玩家喂养频率：一天两次
export const LONGEST_FEED_GAP_HOURS = 14; // 两次喂养之间最长空窗（如 08:00→22:00）
export const STAGE_CAP = 5;           // 阶数上限

// 经验溢出兑换汇率：1 点溢出经验 = 1 金币（可按运营配置调整）
export const XP_OVERFLOW_COIN_RATE = 1;

// 速率由喂养节奏定出：
// 一次喂养把饱食度补到 full，经过最长间隔 gapHours 后恰好剩 floor，
// 于是 perHour = (full - floor) / gapHours。
// 代入默认运营参数：(100 - 30) / 14 = 5 —— 正是事故前的正确速率；
// 事故版本的 50 会在 100/50 = 2 小时内扣光，远早于 14 小时空窗。
export function decayRatePerHour({
  full = FULL_HUNGER,
  floor = MIN_SATIETY_FLOOR,
  gapHours = LONGEST_FEED_GAP_HOURS,
} = {}) {
  if (!Number.isFinite(gapHours) || gapHours <= 0) return 0;
  if (floor >= full) return 0;
  return (full - floor) / gapHours;
}

// 默认衰减速率：由“一天两喂、最长 14 小时、保底 30”反推得到 5/小时。
export const DECAY_PER_HOUR = decayRatePerHour();

// 用玩家真实喂养时间戳反推速率：取相邻两次喂养的最大间隔作为设计空窗。
// 数据不足（少于两次有效喂养）时回落到运营默认节奏。
export function rateFromFeedTimes(timesMs, {
  full = FULL_HUNGER,
  floor = MIN_SATIETY_FLOOR,
  fallback = DECAY_PER_HOUR,
} = {}) {
  const times = (Array.isArray(timesMs) ? timesMs : [])
    .filter((t) => Number.isFinite(t))
    .map(Number)
    .sort((a, b) => a - b);
  let maxGapHours = 0;
  for (let i = 1; i < times.length; i += 1) {
    maxGapHours = Math.max(maxGapHours, (times[i] - times[i - 1]) / HOUR_MS);
  }
  if (maxGapHours <= 0) return fallback;
  return decayRatePerHour({ full, floor, gapHours: maxGapHours });
}

// 喂养：提升饱食、记录喂养时间。纯原语，不做时间衰减；
// 服务层在喂养前应先把当前（随时间衰减后的）饱食度物化出来再调用本函数。
export function feed(pet, item, now) {
  const gain = item?.nutrition ?? 10;
  return { ...pet, hunger: Math.min(FULL_HUNGER, (pet.hunger ?? 0) + gain), fedAt: now };
}

// 连续饱食度（不取整）：结算积分用它，避免整点取整造成窗口边界误差。
// 轨迹是从 fedAt 起按 perHour 线性下降，触底 0 后钳住。
export function satietyAt(pet, now, perHour = DECAY_PER_HOUR) {
  const hours = (now - (pet.fedAt ?? now)) / HOUR_MS;
  const raw = (pet.hunger ?? 0) - hours * perHour;
  return Math.min(FULL_HUNGER, Math.max(0, raw));
}

// 饥饿：随时间下降，返回面板展示用的取整值（行为与旧版兼容）。
export function hunger(pet, now, perHour = DECAY_PER_HOUR) {
  return { value: Math.round(satietyAt(pet, now, perHour)) };
}

// 成长：经验达到阈值就升阶，阶数有上限。
// 封顶时 exp 仍返回 0（兼容既有调用），但额外上报：
//   capped   —— 是否已达上限（显示“满”的判据）
//   ups      —— 本次连升了几阶
//   overflow —— 封顶后无处可去的溢出经验，应由上层转成别的资源或直接封顶。
export function grow(pet, exp, cap = STAGE_CAP) {
  let stage = pet.stage ?? 1;
  let cur = (pet.exp ?? 0) + exp;
  let ups = 0;
  while (stage < cap && cur >= need(stage)) {
    cur -= need(stage);
    stage += 1;
    ups += 1;
  }
  const capped = stage >= cap;
  return {
    stage,
    exp: capped ? 0 : cur,
    capped,
    ups,
    overflow: capped ? Math.max(0, cur) : 0,
  };
}

export function need(stage, base = 100) {
  return base * stage;
}

// 经验条展示状态：封顶判据是 stage >= cap，此时必须显示“满”而不是空条。
export function expStatus(pet, cap = STAGE_CAP) {
  const stage = pet.stage ?? 1;
  if (stage >= cap) {
    return {
      capped: true,
      full: true,
      ratio: 1,
      current: 0,
      required: need(cap),
      stage,
      text: '已满阶',
    };
  }
  const current = pet.exp ?? 0;
  const required = need(stage);
  return {
    capped: false,
    full: false,
    ratio: Math.min(1, current / required),
    current,
    required,
    stage,
    text: `${current}/${required}`,
  };
}

// 封顶溢出经验转资源（默认转金币）。也可以选择直接封顶丢弃，
// 但把溢出转化为资源能避免玩家满阶后继续获得经验却毫无反馈。
export function convertOverflowXp(overflow, rate = XP_OVERFLOW_COIN_RATE) {
  const coins = Math.floor((overflow ?? 0) * rate);
  return { coins, converted: (overflow ?? 0) * rate };
}

// 应用一笔经验：升级、封顶、溢出转化，返回可持久化的新宠物与奖励。
export function applyExp(pet, expGain, {
  cap = STAGE_CAP,
  overflowRate = XP_OVERFLOW_COIN_RATE,
} = {}) {
  const g = grow(pet, expGain, cap);
  const reward = convertOverflowXp(g.overflow, overflowRate);
  return {
    pet: { ...pet, stage: g.stage, exp: g.exp },
    levelUps: g.ups,
    capped: g.capped,
    overflowXp: g.overflow,
    coinReward: reward.coins,
  };
}

// 收益：收益和阶数成正比，饥饿为零时不产出。
// 这是“某一时刻饱食度为 h”的瞬时公式；时间段内的累计收益见 settle.mjs。
export function yieldOf(pet, base = 10) {
  const h = pet.hunger ?? 0;
  if (h <= 0) return { value: 0 };
  return { value: Math.round(base * (pet.stage ?? 1) * (h / 100)) };
}

// 饥饿提示：原因直接由饱食度的值判断，恢复方式固定为喂养。
// 返回 null 表示状态正常、无需提示。
export function hungerNotice(satiety) {
  const h = Number.isFinite(satiety) ? satiety : 0;
  if (h <= 0) {
    const shown = Math.max(0, Math.round(h));
    return {
      code: 'PET_HUNGER_ZERO',
      level: 'error',
      title: '宠物饿了，产出已停止',
      reason: `当前饱食度为 ${shown}（已归零）。产出公式为 基础值 × 阶数 × 饱食度 ÷ 100，饱食度因子为 0，因此宠物产出为 0。`,
      recovery: '喂养宠物（使用任意食物）即可恢复饱食度，产出会随饱食度恢复而恢复。',
      action: 'feed',
    };
  }
  return null;
}

// 基于宠物当前时间状态生成提示。
export function panelNotice(pet, now, perHour = DECAY_PER_HOUR) {
  return hungerNotice(satietyAt(pet, now, perHour));
}

// 前端面板读取接口的视图模型（API DTO）：
// 聚合阶数/经验条（封顶显示满）、饱食度、当前每小时产出与饥饿提示。
export function buildPanel(pet, now, {
  base = 10,
  cap = STAGE_CAP,
  perHour = DECAY_PER_HOUR,
} = {}) {
  const rawHunger = satietyAt(pet, now, perHour);
  const hungerValue = Math.round(rawHunger);
  const expBar = expStatus(pet, cap);
  const instant = yieldOf({ ...pet, hunger: hungerValue }, base);
  const notice = hungerNotice(rawHunger);
  return {
    petId: pet.id ?? null,
    stage: pet.stage ?? 1,
    stageCap: cap,
    stageFull: expBar.full,
    expBar,
    hunger: hungerValue,
    hungerRaw: Math.round(rawHunger * 1000) / 1000,
    decayPerHour: perHour,
    yieldPerHour: instant.value,
    producing: rawHunger > 0,
    notice,
    serverTime: now,
  };
}
