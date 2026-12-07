
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openAccount, settle, spend, view, tickAt, makeup } from '../src/staminasrv.mjs';

const MIN = 60000;

test('新账号满体力且没有计时起点', () => {
  assert.deepEqual(openAccount(100), { value: 100, originMs: null });
});

test('满体力时结算不产生恢复', () => {
  const r = settle(openAccount(100), 100, 10 * MIN);
  assert.equal(r.account.value, 100);
  assert.equal(r.gain, 0);
  assert.equal(r.account.originMs, null);
});

test('从满体力消耗：起点写在消耗时刻', () => {
  const r = spend(openAccount(100), 20, 5 * MIN);
  assert.equal(r.ok, true);
  assert.deepEqual(r.account, { value: 80, originMs: 5 * MIN });
});

test('起点只在首次跌破上限时写入，后续消耗不重置', () => {
  const first = spend(openAccount(100), 20, 5 * MIN);
  const second = spend(first.account, 10, 9 * MIN);
  assert.equal(second.account.originMs, 5 * MIN);
  assert.equal(second.account.value, 70);
});

test('不足一分钟不恢复，余量留在起点里顺延', () => {
  const r = settle({ value: 80, originMs: 5 * MIN }, 100, 5 * MIN + 59000);
  assert.equal(r.account.value, 80);
  assert.equal(r.account.originMs, 5 * MIN);
});

test('整分钟按速率恢复且保留原起点', () => {
  const r = settle({ value: 80, originMs: 5 * MIN }, 100, 15 * MIN);
  assert.equal(r.account.value, 90);
  assert.equal(r.account.originMs, 5 * MIN);
});

test('恢复到上限后计时器停、起点清空', () => {
  const r = settle({ value: 95, originMs: 0 }, 100, 10 * MIN);
  assert.equal(r.account.value, 100);
  assert.equal(r.account.originMs, null);
  assert.equal(r.capped, true);
});

test('不够消耗被拒绝并给出等待时长', () => {
  const r = spend({ value: 10, originMs: 0 }, 30, 0);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'not_enough');
  assert.equal(r.short, 20);
  assert.equal(r.waitMs, 20 * MIN);
});

// 回归：旧客户端把起点冻在最后一次读取时刻，满着放很久后一消耗就立刻回满
test('满着放一天再消耗不会立刻回满（冻结起点缺陷回归）', () => {
  let acc = openAccount(100);
  acc = spend(acc, 30, 0).account;              // t=0 跌破上限，起点=0
  acc = settle(acc, 100, 70 * MIN).account;     // 70 分钟后回满，起点清空
  const afterLongIdle = settle(acc, 100, 24 * 60 * MIN).account; // 满着放一天：不读也不计时
  assert.equal(afterLongIdle.value, 100);
  assert.equal(afterLongIdle.originMs, null);
  const spent = spend(afterLongIdle, 30, 24 * 60 * MIN); // 再消耗
  assert.equal(spent.account.value, 70);        // 是 70，而不是被白送回 100
  assert.equal(spent.account.originMs, 24 * 60 * MIN);
});

test('视图按整分钟给值', () => {
  const v = view({ value: 80, originMs: 0 }, 100, 10 * MIN + 45000);
  assert.equal(v.value, 90);
  assert.equal(v.capped, false);
});

test('视图 ttl 对齐下一个整分钟', () => {
  const v = view({ value: 80, originMs: 0 }, 100, 10 * MIN + 45000);
  assert.equal(v.ttlMs, 15000);
});

test('已满时视图不需要定时刷新', () => {
  const v = view(openAccount(100), 100, 99 * MIN);
  assert.equal(v.ttlMs, null);
  assert.equal(v.capped, true);
});

test('客户端插值：分钟内不变，跨分钟才跳', () => {
  const at = 10 * MIN;
  assert.equal(tickAt(90, at, at + 30000), 90);
  assert.equal(tickAt(90, at, at + MIN), 91);
  assert.equal(tickAt(90, at, at + 3 * MIN + 5000), 93);
});

test('维护补发按封顶时长计算，超出部分丢弃', () => {
  // 维护 8 小时，封顶 4 小时：只补 240 点，剩下 4 小时被截断
  const r = makeup({ value: 10, originMs: 0 }, 100, 8 * 60 * MIN, 8 * 60 * MIN);
  assert.equal(r.gain, 240);
  assert.equal(r.creditedMs, 4 * 60 * MIN);
  assert.equal(r.discardedMs, 4 * 60 * MIN);
  assert.equal(r.account.value, 100);
  assert.equal(r.account.originMs, null);
  assert.equal(r.capped, true);
});

test('维护短于封顶：按实际时长补发且不截断', () => {
  const r = makeup({ value: 50, originMs: 0 }, 100, 30 * MIN, 60 * MIN);
  assert.equal(r.gain, 30);
  assert.equal(r.discardedMs, 0);
  assert.equal(r.account.value, 80);
  assert.equal(r.account.originMs, 60 * MIN); // 仍未满，起点落在维护结束时刻
});

test('封顶按单次维护典型时长可配', () => {
  const r = makeup({ value: 0, originMs: null }, 1000, 120 * MIN, 120 * MIN, { capMs: 60 * MIN });
  assert.equal(r.gain, 60);
  assert.equal(r.account.value, 60);
});

test('多设备读同一份账号状态，结果一致', () => {
  // 手机和平板不再各自计时：都拿服务端账号状态在同一时刻结算
  const server = { value: 70, originMs: 0 };
  const phone = settle(server, 100, 15 * MIN);
  const tablet = settle(server, 100, 15 * MIN);
  assert.deepEqual(phone, tablet);
  assert.equal(phone.account.value, 85);
});
