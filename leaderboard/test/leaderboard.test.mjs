
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rank, page, shouldRefresh, self } from '../src/leaderboard.mjs';

test('按分数降序', () => {
  assert.equal(rank([{ id: 'a', score: 1 }, { id: 'b', score: 2 }])[0].id, 'b');
});
test('第一名名次为一', () => {
  assert.equal(rank([{ id: 'a', score: 9 }])[0].rank, 1);
});
test('同分并列', () => {
  const r = rank([{ id: 'a', score: 5 }, { id: 'b', score: 5 }]);
  assert.equal(r[0].rank, r[1].rank);
});
test('并列之后名次跳过', () => {
  const r = rank([{ id: 'a', score: 5 }, { id: 'b', score: 5 }, { id: 'c', score: 1 }]);
  assert.equal(r[2].rank, 3);
});
test('分页取第二页', () => {
  const r = rank(Array.from({ length: 10 }, (_, i) => ({ id: 'p' + i, score: 10 - i })));
  assert.equal(page(r, 2, 3)[0].rank, 4);
});
test('节流期内不刷新', () => {
  assert.equal(shouldRefresh(0, 1000).refresh, false);
});
test('超过间隔刷新', () => {
  assert.equal(shouldRefresh(0, 9999).refresh, true);
});
test('能定位自己', () => {
  const r = rank([{ id: 'a', score: 5 }]);
  assert.equal(self(r, 'a').rank, 1);
});
test('不在榜返回空', () => {
  assert.equal(self([], 'x'), null);
});
