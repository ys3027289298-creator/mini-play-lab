
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accept, advance, complete, abandon } from '../src/quest.mjs';

test('首次接取成功', () => {
  assert.equal(accept({ active: [], done: [] }, { id: 'q' }).ok, true);
});
test('重复接取被拒', () => {
  assert.equal(accept({ active: ['q'], done: [] }, { id: 'q' }).reason, 'already');
});
test('前置未完成不能接', () => {
  assert.equal(accept({ active: [], done: [] }, { id: 'q', requires: ['p'] }).reason, 'locked');
});
test('前置完成可接', () => {
  assert.equal(accept({ active: [], done: ['p'] }, { id: 'q', requires: ['p'] }).ok, true);
});
test('匹配类型才推进', () => {
  const r = advance({ active: ['q'], kinds: { q: 'kill' }, progress: {} }, 'kill', 2);
  assert.equal(r.progress.q, 2);
});
test('不匹配不推进', () => {
  const r = advance({ active: ['q'], kinds: { q: 'kill' }, progress: {} }, 'walk', 2);
  assert.equal(r.progress.q, 0);
});
test('目标达标可交', () => {
  const r = complete({ active: ['q'], done: [], progress: { q: 5 } }, { id: 'q', target: 5 });
  assert.equal(r.ok, true);
});
test('未达标不能交', () => {
  const r = complete({ active: ['q'], done: [], progress: { q: 1 } }, { id: 'q', target: 5 });
  assert.equal(r.reason, 'not_done');
});
test('放弃清空进度', () => {
  const r = abandon({ active: ['q'], progress: { q: 3 } }, 'q');
  assert.equal(r.progress.q, 0);
});
