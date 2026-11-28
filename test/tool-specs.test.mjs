import assert from 'node:assert/strict';
import test from 'node:test';
import { TOOL_NAMES, buildToolSpecs } from '../lib/tool-specs.js';

const specs = buildToolSpecs({});
const byName = new Map(specs.map((spec) => [spec.name, spec]));

test('五个工具齐全，名字与常量一致', () => {
  assert.deepEqual(specs.map((spec) => spec.name).sort(), [...TOOL_NAMES].sort());
});

test('每个工具都有描述与 output schema', () => {
  for (const spec of specs) {
    assert.ok(spec.description.length > 20, spec.name + ' needs a usable description');
    assert.equal(typeof spec.output.schema, 'object');
    assert.equal(typeof spec.output.render, 'function');
  }
});

test('act 的 kind 是封闭枚举', () => {
  const kind = byName.get('isolated_browser_act').parameters.kind;
  assert.deepEqual(kind.enum, ['click', 'type', 'key', 'scroll', 'waitFor']);
  assert.equal(kind.required, true);
});

test('没有运行中的浏览器时，依赖会话的工具都直接报错', async () => {
  for (const name of ['isolated_browser_goto', 'isolated_browser_screenshot']) {
    await assert.rejects(() => byName.get(name).execute({ url: 'about:blank' }), /call isolated_browser_start first/);
  }
  await assert.rejects(
    () => byName.get('isolated_browser_act').execute({ kind: 'click', x: 1, y: 1 }),
    /call isolated_browser_start first/,
  );
});

test('stop 在没起过的状态下是幂等的', async () => {
  assert.deepEqual(await byName.get('isolated_browser_stop').execute({}), { stopped: false, port: 0 });
});

test('start 在找不到浏览器时给出可操作的报错', async () => {
  const broken = buildToolSpecs({ browserPath: 'definitely-not-a-real-browser-path-xyz' });
  const start = broken.find((spec) => spec.name === 'isolated_browser_start');
  await assert.rejects(() => start.execute({}), /install Edge\/Chrome\/Chromium or set config.browserPath/);
});
