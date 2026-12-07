
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claim, expired, claimAll, canReceive } from '../src/rewardmail.mjs';

test('未领可领', () => {
  assert.equal(claim({ claimed: false }, 0).ok, true);
});
test('已领不能重复领', () => {
  assert.equal(claim({ claimed: true }, 0).reason, 'claimed');
});
test('过期不能领', () => {
  assert.equal(claim({ claimed: false, expiresAt: 1 }, 100).reason, 'expired');
});
test('领取返回附件', () => {
  assert.equal(claim({ claimed: false, items: [1] }, 0).items.length, 1);
});
test('过期很久的才清理', () => {
  // 100 天之后才超过 7 天的保留期
  assert.equal(expired([{ expiresAt: 1 }], 100 * 86400000).length, 1);
});
test('刚过期不清理', () => {
  assert.equal(expired([{ expiresAt: 1 }], 1000).length, 0);
});
test('批量领取跳过已领', () => {
  const r = claimAll([{ id: 1, claimed: true }], 0);
  assert.equal(r.skipped.length, 1);
});
test('批量领取汇总附件', () => {
  const r = claimAll([{ id: 1, claimed: false, items: ['a'] }], 0);
  assert.deepEqual(r.got, ['a']);
});
test('邮箱未满可收', () => {
  assert.equal(canReceive(5).ok, true);
});
test('邮箱满了拒收', () => {
  assert.equal(canReceive(100).ok, false);
});
