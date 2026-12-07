
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, simulate, compare, needsCrossCheck, scanWindow } from '../src/replay.mjs';

// 同一份对局：第一回合纯数值，第二、三回合各有一次暴击判定
const ACTIONS = [
  { round: 1, atk: 700, def: 400 },
  { round: 1, atk: 900, def: 500 },
  { round: 1, atk: 600, def: 300 },
  { round: 2, atk: 500, def: 300, critChance: 0.5 },
  { round: 3, atk: 900, def: 300 },
  { round: 3, atk: 800, def: 300 },
  { round: 3, atk: 890, def: 300 },
  { round: 3, atk: 300, def: 200, critChance: 0.5 },
];
// 服务端种子 8：第二回合暴击、第三回合不暴击；客户端自造的种子 1 恰好相反
const REPLAY = { header: { seed: 8 }, actions: ACTIONS };

test('头里有种子才接受解析', () => {
  assert.equal(parse(REPLAY).header.seed, 8);
  assert.throws(() => parse({ header: {}, actions: [] }), /missing_seed/);
});

test('种子只有一个来源：头里的值决定随机序列', () => {
  const a = simulate(REPLAY);
  const b = simulate(REPLAY);
  assert.deepEqual(a, b);
  assert.equal(a.seed, 8);
  assert.notDeepEqual(simulate({ ...REPLAY, header: { seed: 1 } }).rounds, a.rounds);
});

test('第二回合分叉：服务端暴击，客户端用自造种子没暴击', () => {
  const server = simulate(REPLAY);
  const client = simulate({ ...REPLAY, header: { seed: 1 } });
  const r = compare(server, client);
  assert.equal(r.firstDiff, 2);
  assert.equal(r.rounds[0].server, r.rounds[0].client, '第一回合完全相同');
  assert.equal(r.diffs.length, 2);
});

test('修好之后逐回合一致，第三回合都是 1790', () => {
  const r = compare(simulate(REPLAY), simulate(REPLAY));
  assert.equal(r.equal, true);
  assert.equal(r.rounds[2].server, 1790);
  assert.equal(r.rounds[2].client, 1790);
});

test('有暴击判定才要跑双端比对', () => {
  assert.equal(needsCrossCheck(REPLAY), true);
  assert.equal(needsCrossCheck({ actions: ACTIONS.filter((a) => !a.critChance) }), false);
});

test('扫描窗口按对局量定出且封顶封底', () => {
  assert.equal(scanWindow(1), 21600000);
  assert.equal(scanWindow(6000), 1200000);
  assert.equal(scanWindow(1e9), 60000);
  assert.equal(scanWindow(0), 21600000);
});
