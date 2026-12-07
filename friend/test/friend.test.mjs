
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request, accept, full, remove } from '../src/friend.mjs';

test('申请入列', () => {
  assert.equal(request([], 'a', 'b').list.length, 1);
});
test('重复申请被识别', () => {
  assert.equal(request([{ from: 'a', to: 'b' }], 'a', 'b').dup, true);
});
test('互相申请被识别', () => {
  assert.equal(request([{ from: 'b', to: 'a' }], 'a', 'b').mutual, true);
});
test('同意后双向为好友', () => {
  const r = accept({}, { from: 'a', to: 'b' });
  assert.ok(r.friends.a.includes('b') && r.friends.b.includes('a'));
});
test('同意不重复加', () => {
  const r = accept({ a: ['b'] }, { from: 'a', to: 'b' });
  assert.equal(r.friends.a.filter((x) => x === 'b').length, 1);
});
test('未达上限', () => {
  assert.equal(full({ a: ['b'] }, 'a', 2).full, false);
});
test('达到上限', () => {
  assert.equal(full({ a: ['b', 'c'] }, 'a', 2).full, true);
});
test('删除双向', () => {
  const r = remove({ a: ['b'], b: ['a'] }, 'a', 'b');
  assert.ok(!r.friends.a.includes('b') && !r.friends.b.includes('a'));
});
