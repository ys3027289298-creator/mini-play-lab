
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compatible, widen, capRatio, teamRank, powerOf, botStrength, timeout } from '../src/matchmaking.mjs';

test('段位接近可匹配', () => {
  assert.equal(compatible({ rank: 5 }, { rank: 6 }).ok, true);
});
test('段位差距过大不匹配', () => {
  assert.equal(compatible({ rank: 1 }, { rank: 9 }).ok, false);
});
test('段位差被算出', () => {
  assert.equal(compatible({ rank: 1 }, { rank: 4 }).gap, 3);
});
test('刚开始范围窄', () => {
  assert.equal(widen(0), 2);
});
test('等一分钟放宽一档', () => {
  assert.equal(widen(60000), 3);
});
test('放宽到硬顶就停，不会一路放到全服混排', () => {
  assert.equal(widen(99999999), 5);
});
test('硬顶不超过段位总数的一半', () => {
  assert.ok(widen(99999999) <= 10 * 0.5);
});
test('硬顶由保护期长度定出', () => {
  assert.equal(capRatio({ protectionMin: 2 }), 0.4);
  assert.equal(capRatio({ protectionMin: 10 }), 0.5);
});
test('比例可配置时硬顶跟着变', () => {
  assert.equal(widen(99999999, { ratio: 0.3 }), 3);
});
test('队伍按平均分', () => {
  assert.equal(teamRank([{ rank: 2 }, { rank: 4 }]), 3);
});
test('空队伍返回 null', () => {
  assert.equal(teamRank([]), null);
});
test('带人队伍按战力加权，不被平均拉低', () => {
  const members = [{ id: 'a', rank: 1 }, { id: 'b', rank: 1 }, { id: 'c', rank: 8 }];
  const powers = { a: { value: 100, at: 0 }, b: { value: 100, at: 0 }, c: { value: 800, at: 0 } };
  assert.equal(teamRank(members, { powers, now: 0 }), 6.6);
});
test('加权后带人队伍进不了低端局', () => {
  const members = [{ id: 'a', rank: 1 }, { id: 'b', rank: 1 }, { id: 'c', rank: 8 }];
  const powers = { a: { value: 100, at: 0 }, b: { value: 100, at: 0 }, c: { value: 800, at: 0 } };
  const score = teamRank(members, { powers, now: 0 });
  assert.equal(compatible({ rank: score }, { rank: 2 }, { maxGap: 2 }).ok, false);
});
test('战力缓存十分钟内有效', () => {
  assert.equal(powerOf('a', { a: { value: 500, at: 0 } }, 9 * 60000).value, 500);
});
test('缓存超时视为不可用', () => {
  const r = powerOf('a', { a: { value: 500, at: 0 } }, 11 * 60000);
  assert.equal(r.value, null);
  assert.equal(r.stale, true);
});
test('缓存过期后队伍退回平均分', () => {
  const members = [{ id: 'a', rank: 1 }, { id: 'b', rank: 1 }, { id: 'c', rank: 8 }];
  const powers = { a: { value: 100, at: 0 }, b: { value: 100, at: 0 }, c: { value: 800, at: 0 } };
  assert.equal(teamRank(members, { powers, now: 20 * 60000 }), 10 / 3);
});
test('机器人强度随对局水平浮动', () => {
  const low = botStrength([{ rank: 1 }, { rank: 2 }, { rank: 3 }], { rand: () => 0.5 });
  const high = botStrength([{ rank: 7 }, { rank: 8 }, { rank: 9 }], { rand: () => 0.5 });
  assert.equal(low.rank, 2);
  assert.equal(high.rank, 8);
});
test('机器人浮动幅度由真实玩家分布定出', () => {
  const tight = botStrength([{ rank: 5 }, { rank: 5 }, { rank: 5 }], { rand: () => 0.5 });
  const loose = botStrength([{ rank: 2 }, { rank: 5 }, { rank: 8 }], { rand: () => 0.5 });
  assert.equal(tight.spread, 0);
  assert.ok(loose.spread > 0);
  assert.equal(loose.range[0] < loose.mean && loose.range[1] > loose.mean, true);
});
test('机器人不会超出段位池', () => {
  const r = botStrength([{ rank: 1 }, { rank: 1 }], { rand: () => 0 });
  assert.ok(r.rank >= 1 && r.rank <= 10);
});
test('等待过久超时', () => {
  assert.equal(timeout(999999).timeout, true);
});
test('未超时不标记', () => {
  assert.equal(timeout(1000).timeout, false);
});
test('凌晨超时塞的机器人强度跟对局走', () => {
  const lobby = [{ rank: 1 }, { rank: 2 }, { rank: 3 }];
  const r = timeout(999999, { lobby, rand: () => 0.5 });
  assert.equal(r.timeout, true);
  assert.equal(r.bot.rank, 2);
});
test('没超时不塞机器人', () => {
  const r = timeout(1000, { lobby: [{ rank: 1 }] });
  assert.equal(r.bot, null);
});
