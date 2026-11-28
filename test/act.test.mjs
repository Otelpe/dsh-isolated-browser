import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluatePointExpression, performAct, virtualKeyCode } from '../lib/act.js';

test('常用导航键有虚拟键码', () => {
  assert.equal(virtualKeyCode('Enter'), 13);
  assert.equal(virtualKeyCode('Escape'), 27);
  assert.equal(virtualKeyCode('ArrowDown'), 40);
});

test('未知键返回 0，交给浏览器自己判定', () => {
  assert.equal(virtualKeyCode('F13'), 0);
});

test('选择器表达式会转义引号，避免注入', () => {
  const expression = evaluatePointExpression('a[data-x="q\\"z"]');
  assert.ok(expression.includes('document.querySelector('));
  assert.ok(expression.includes('getBoundingClientRect'));
  assert.equal(expression.includes('q"z'), false);
});

test('type 缺少 text 时报错', async () => {
  await assert.rejects(() => performAct({ send: async () => ({}) }, { kind: 'type' }), /requires text/);
});

test('key 缺少 key 时报错', async () => {
  await assert.rejects(() => performAct({ send: async () => ({}) }, { kind: 'key' }), /requires key/);
});

test('click 既没选择器也没坐标时报错', async () => {
  await assert.rejects(() => performAct({ send: async () => ({}) }, { kind: 'click' }), /selector or both x and y/);
});

test('click 有坐标时真的发出按下与抬起', async () => {
  const sent = [];
  const page = { send: async (method, params) => { sent.push([method, params]); return {}; } };
  const result = await performAct(page, { kind: 'click', x: 10, y: 20 });
  assert.equal(result.ok, true);
  const types = sent.map(([method, params]) => method + ':' + (params.type ?? ''));
  assert.ok(types.includes('Input.dispatchMouseEvent:mousePressed'));
  assert.ok(types.includes('Input.dispatchMouseEvent:mouseReleased'));
});

test('选择器定位失败时不点 (0,0)', async () => {
  const page = {
    send: async () => ({ result: { value: JSON.stringify({ error: 'no element matches selector' }) } }),
  };
  await assert.rejects(() => performAct(page, { kind: 'click', selector: '#missing' }), /no element matches selector/);
});

test('waitFor 缺少选择器时报错', async () => {
  await assert.rejects(() => performAct({ send: async () => ({}) }, { kind: 'waitFor' }), /requires selector/);
});
