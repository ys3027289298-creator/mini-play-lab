
// 回放：种子来源、按操作序列重算、逐回合比对、覆盖判据、异步扫描窗口

// 解析：播放和导出客服共用这一套解析。种子只认回放头里的服务端下发值，
// 头里没有种子字段就拒绝，否则两边各自造种子，整条链路无法自证
export function parse(raw) {
  const replay = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!Number.isInteger(replay?.header?.seed)) throw new Error("missing_seed");
  return replay;
}

// 重算：按操作序列重放，随机判定只读头里的种子；同一序列重算两次结果必须完全一样
export function simulate(replay) {
  const { header, actions = [] } = parse(replay);
  const rand = seeded(header.seed);
  const rounds = new Map();
  for (const a of actions) {
    const crit = a.critChance > 0 ? rand() < a.critChance : false;
    const base = Math.max(1, a.atk - a.def);
    const value = Math.round(base * (crit ? (a.critMul ?? 1.5) : 1));
    rounds.set(a.round, (rounds.get(a.round) ?? 0) + value);
  }
  return { seed: header.seed, rounds: [...rounds].map(([round, total]) => ({ round, total })).sort((x, y) => x.round - y.round) };
}

// 比对：逐回合打出两边的中间值，第一处不同的回合就是分叉点
export function compare(server, client) {
  const rows = new Map();
  for (const r of server.rounds) rows.set(r.round, { round: r.round, server: r.total, client: null });
  for (const r of client.rounds) rows.set(r.round, { round: r.round, server: rows.get(r.round)?.server ?? null, client: r.total });
  const rounds = [...rows.values()].sort((x, y) => x.round - y.round);
  const diffs = rounds.filter((r) => r.server !== r.client);
  return { equal: diffs.length === 0, firstDiff: diffs[0]?.round ?? null, rounds, diffs };
}

// 覆盖：纯数值对局不受种子影响，只有包含随机判定的回放才需要跑双端比对
export function needsCrossCheck(replay) {
  return (replay?.actions ?? []).some((a) => (a.critChance ?? 0) > 0 || a.random === true);
}

// 扫描：比对是异步的，定时任务扫最近记录；窗口按对局量定出，量大量小都有上下限
export function scanWindow(perHour, { batch = 2000, minMs = 60000, maxMs = 21600000 } = {}) {
  if (!Number.isFinite(perHour) || perHour <= 0) return maxMs;
  const ms = Math.ceil((batch / perHour) * 3600000);
  return Math.min(maxMs, Math.max(minMs, ms));
}

// 随机序列：种子相同序列相同，种子不同从第一次判定起就不同
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
