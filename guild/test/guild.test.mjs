
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, promote, active, kick } from '../src/guild.mjs';

test('加入成功', () => {
  assert.equal(join([], 'a').ok, true);
});
test('满了拒绝', () => {
  assert.equal(join([{ user: 'x' }], 'a', 1).reason, 'full');
});
test('重复加入被拒', () => {
  assert.equal(join([{ user: 'a' }], 'a').reason, 'already');
});
test('默认职位是成员', () => {
  assert.equal(join([], 'a').members[0].rank, 'member');
});
test('转让会长旧的降级', () => {
  const r = promote([{ user: 'a', rank: 'leader' }, { user: 'b', rank: 'member' }], 'b', 'leader');
  assert.equal(r.members.find((m) => m.user === 'a').rank, 'elder');
});
test('只有新会长是会长', () => {
  const r = promote([{ user: 'a', rank: 'leader' }, { user: 'b' }], 'b', 'leader');
  assert.equal(r.members.filter((m) => m.rank === 'leader').length, 1);
});
test('活跃累加', () => {
  assert.equal(active([{ user: 'a', active: 10 }], 'a', 5).members[0].active, 15);
});
test('不能踢会长', () => {
  assert.equal(kick([{ user: 'a', rank: 'leader' }], 'a', 'x').reason, 'is_leader');
});
test('踢人成功', () => {
  assert.equal(kick([{ user: 'b' }], 'b', 'x').ok, true);
});
test('踢人留记录', () => {
  assert.equal(kick([{ user: 'b' }], 'b', 'inactive').log.reason, 'inactive');
});
test('踢不存在的人被拒', () => {
  assert.equal(kick([], 'z', 'x').reason, 'not_found');
});
