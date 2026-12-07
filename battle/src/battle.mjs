
// 战斗结算：伤害、防御、暴击、溢出
export function damage(atk, def, { crit = false, critMul = 1.5 } = {}) {
  const base = Math.max(1, atk - def);
  return { value: Math.round(base * (crit ? critMul : 1)), crit };
}

// 溢出：伤害不能超过剩余血量，否则统计里会出现负血
export function apply(hp, dmg) {
  return { hp: Math.max(0, hp - dmg), overkill: Math.max(0, dmg - hp) };
}

// 回合：同一回合内的结算顺序由速度定出，速度相同按编号，保证可复现
export function order(units) {
  return [...units].sort((a, b) => b.speed - a.speed || String(a.id).localeCompare(String(b.id)));
}

// 结果：一方全灭即结束，不能继续算
export function over(units) {
  const alive = units.filter((u) => u.hp > 0);
  return { over: alive.length <= 1, winner: alive.length === 1 ? alive[0].side : null };
}
