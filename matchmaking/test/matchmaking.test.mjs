
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compatible, widen, teamRank, timeout } from '../src/matchmaking.mjs';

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
test('放宽有上限', () => {
  assert.equal(widen(99999999), 8);
});
test('队伍按平均分', () => {
  assert.equal(teamRank([{ rank: 2 }, { rank: 4 }]), 3);
});
test('空队伍返回 null', () => {
  assert.equal(teamRank([]), null);
});
test('等待过久超时', () => {
  assert.equal(timeout(999999).timeout, true);
});
test('未超时不标记', () => {
  assert.equal(timeout(1000).timeout, false);
});
