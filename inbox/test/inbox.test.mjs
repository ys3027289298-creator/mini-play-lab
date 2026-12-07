
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliver, markRead, claim, expire } from '../src/inbox.mjs';

test('投递成功', () => {
  assert.equal(deliver([], { id: 1 }).ok, true);
});
test('新邮件在上', () => {
  assert.equal(deliver([{ id: 1 }], { id: 2 }).box[0].id, 2);
});
test('满时拒绝并给最旧的', () => {
  assert.equal(deliver([{ id: 1 }], { id: 2 }, 1).oldest.id, 1);
});
test('批量已读', () => {
  assert.equal(markRead([{ id: 1 }], [1]).box[0].read, true);
});
test('跳过不存在的', () => {
  assert.deepEqual(markRead([{ id: 1 }], [9]).skipped, [9]);
});
test('领取附件成功', () => {
  assert.equal(claim({ id: 1, attachments: ['a'] }, []).ok, true);
});
test('重复领取被拒', () => {
  assert.equal(claim({ id: 1, attachments: ['a'] }, [1]).reason, 'already');
});
test('无附件被拒', () => {
  assert.equal(claim({ id: 1, attachments: [] }, []).reason, 'empty');
});
test('过期被清理', () => {
  assert.deepEqual(expire([{ id: 1, at: 0 }], 31 * 86400000).removed, [1]);
});
test('新鲜的保留', () => {
  assert.equal(expire([{ id: 1, at: 0 }], 0).keep.length, 1);
});
