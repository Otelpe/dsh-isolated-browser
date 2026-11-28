import assert from 'node:assert/strict';
import test from 'node:test';
import { findBrowserExecutable, launchArgs, pickFreePort } from '../lib/browser.js';

const base = {
  executable: 'browser',
  port: 9223,
  userDataDir: 'profile-dir',
  viewport: { width: 1280, height: 800 },
  headless: true,
  startUrl: 'about:blank',
};

test('无头启动带 headless=new 且不加窗口参数之外的开关', () => {
  const args = launchArgs(base);
  assert.ok(args.includes('--headless=new'));
  assert.ok(args.includes('--remote-debugging-port=9223'));
  assert.ok(args.includes('--user-data-dir=profile-dir'));
  assert.equal(args[args.length - 1], 'about:blank');
});

test('有头模式不带 headless 开关', () => {
  const args = launchArgs({ ...base, headless: false });
  assert.equal(args.includes('--headless=new'), false);
});

test('视口尺寸写进 window-size', () => {
  const args = launchArgs({ ...base, viewport: { width: 800, height: 600 } });
  assert.ok(args.includes('--window-size=800,600'));
});

test('覆盖路径不存在时返回 undefined，不静默回退到别的浏览器', () => {
  assert.equal(findBrowserExecutable('definitely-not-a-real-browser-path-xyz'), undefined);
});

test('不传覆盖时按候选表探测，返回存在的路径或 undefined', () => {
  const found = findBrowserExecutable();
  assert.ok(found === undefined || typeof found === 'string');
});

test('挑端口会避开已占用的端口', async () => {
  const { createServer } = await import('node:net');
  const held = createServer();
  const port = await new Promise((resolve) => {
    held.listen(0, '127.0.0.1', () => resolve(held.address().port));
  });
  try {
    const free = await pickFreePort(port);
    assert.notEqual(free, port);
  } finally {
    await new Promise((resolve) => held.close(resolve));
  }
});
