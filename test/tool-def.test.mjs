import assert from 'node:assert/strict';
import test from 'node:test';
import { ToolArgsError, defineLocalTool, specToJsonSchema, validateAgainstSchema } from '../lib/tool-def.js';
import { buildToolSpecs } from '../lib/tool-specs.js';

test('属性里的 required: true 被提到父级 required 数组', () => {
  const schema = specToJsonSchema({ url: { type: 'string', required: true }, note: { type: 'string' } });
  assert.deepEqual(schema.required, ['url']);
  assert.equal(schema.properties.url.type, 'string');
  assert.equal('required' in schema.properties.url, false);
});

test('required: false 必须被丢弃，绝不留在属性里', () => {
  const schema = specToJsonSchema({ url: { type: 'string', required: false } });
  assert.equal('required' in schema.properties.url, false);
  assert.equal(schema.required, undefined);
  // 这正是把 DeepSeek 请求打成 400 的那颗地雷：布尔 required 被当成数组校验。
  assert.equal(JSON.stringify(schema).includes('"required":false'), false);
});

test('嵌套对象里的 required: false 同样被丢弃', () => {
  const schema = specToJsonSchema({
    box: { type: 'object', properties: { w: { type: 'integer', required: false } } },
  });
  assert.equal('required' in schema.properties.box.properties.w, false);
});

test('嵌套对象的必填各自归位', () => {
  const schema = specToJsonSchema({
    viewport: {
      type: 'object',
      required: true,
      properties: { width: { type: 'integer', required: true }, height: { type: 'integer' } },
    },
  });
  assert.deepEqual(schema.required, ['viewport']);
  assert.deepEqual(schema.properties.viewport.required, ['width']);
});

test('数组 items 也会被转换', () => {
  const schema = specToJsonSchema({
    todos: { type: 'array', required: true, items: { type: 'object', properties: { text: { type: 'string', required: true } } } },
  });
  assert.deepEqual(schema.properties.todos.items.required, ['text']);
});

test('枚举原样保留', () => {
  const schema = specToJsonSchema({ kind: { type: 'string', required: true, enum: ['a', 'b'] } });
  assert.deepEqual(schema.properties.kind.enum, ['a', 'b']);
});

test('缺必填字段会报出来', () => {
  const schema = specToJsonSchema({ url: { type: 'string', required: true } });
  assert.deepEqual(validateAgainstSchema(schema, {}), ['url is required']);
});

test('类型不符会报出来', () => {
  const schema = specToJsonSchema({ n: { type: 'integer', required: true } });
  assert.deepEqual(validateAgainstSchema(schema, { n: 'x' }), ['n must be integer']);
  assert.deepEqual(validateAgainstSchema(schema, { n: 1.5 }), ['n must be integer']);
});

test('枚举外的值会报出来', () => {
  const schema = specToJsonSchema({ kind: { type: 'string', required: true, enum: ['a'] } });
  assert.deepEqual(validateAgainstSchema(schema, { kind: 'z' }), ['kind must be one of a']);
});

test('嵌套对象里的错误带路径', () => {
  const schema = specToJsonSchema({ box: { type: 'object', required: true, properties: { w: { type: 'integer', required: true } } } });
  assert.deepEqual(validateAgainstSchema(schema, { box: {} }), ['box.w is required']);
});

test('defineLocalTool 产出名字、描述、schema 与 execute', async () => {
  const tool = defineLocalTool({
    name: 'demo',
    description: 'a demo tool used by tests',
    parameters: { x: { type: 'integer', required: true } },
    output: { schema: { type: 'object', additionalProperties: false, properties: { ok: { type: 'boolean', required: true } } }, render: () => [{ type: 'text', text: 'ok' }] },
    execute: async (args) => ({ ok: args.x === 1 }),
  });
  assert.equal(tool.name, 'demo');
  assert.deepEqual(tool.parameters.required, ['x']);
  assert.deepEqual(await tool.execute({ x: 1 }), { ok: true });
  assert.equal(tool.output.schema.required[0], 'ok');
});

test('参数不合法时抛 ToolArgsError', async () => {
  const tool = defineLocalTool({
    name: 'demo2',
    description: 'a demo tool used by tests',
    parameters: { x: { type: 'integer', required: true } },
    output: { schema: { type: 'object', properties: {} }, render: () => [] },
    execute: async () => ({}),
  });
  await assert.rejects(() => tool.execute({}), (error) => {
    assert.ok(error instanceof ToolArgsError);
    assert.match(error.message, /x is required/);
    return true;
  });
});

test('每个真实工具生成的 schema 都合法：required 只能是数组', () => {
  const walk = (node, path) => {
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, path + '[' + i + ']'));
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'required') {
        assert.ok(Array.isArray(value), path + '.required must be an array, got ' + JSON.stringify(value));
      }
      walk(value, path + '.' + key);
    }
  };
  for (const spec of buildToolSpecs({})) {
    const tool = defineLocalTool(spec);
    walk(tool.parameters, spec.name + '.parameters');
    walk(tool.output.schema, spec.name + '.output.schema');
  }
});
