/**
 * 自带的工具定义层。
 *
 * 为什么不用 @deepseek-ai/dsh-tools：从 npm/link 装进 profile 的插件解析不到宿主的
 * 内部包（宿主包在 app.asar 里，不在 profile 的 node_modules 链上）。自己实现一层
 * 只依赖纯数据的转换与校验，插件就能在任何装了 DSH 的机器上加载。
 *
 * 规格形状与宿主一致：对象属性里的 required: true 会被提到父级的 required 数组。
 */

export interface ToolSpecLike {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output: {
    schema: Record<string, unknown>;
    render: (args: unknown, value: never) => unknown;
  };
  execute: (args: never, exec: unknown) => Promise<unknown>;
}

export class ToolArgsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolArgsError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 把「属性里带 required: true」的简化规格转成标准 JSON Schema。
 *
 * 两种输入都要认：工具参数传的是属性表本身（{ url: {...} }），
 * 而 output.schema 传的是完整对象 schema（{ type: 'object', properties: {...} }）。
 */
export function specToJsonSchema(node: unknown): Record<string, unknown> {
  if (!isRecord(node)) return { type: 'object', additionalProperties: false, properties: {} };

  const looksLikePropertyTable = node.type === undefined && node.properties === undefined;
  if (looksLikePropertyTable) {
    const { properties, required } = convertProperties(node);
    const schema: Record<string, unknown> = { type: 'object', additionalProperties: false, properties };
    if (required.length > 0) schema.required = required;
    return schema;
  }

  const converted = convertNode(node);
  delete converted.__required;
  return converted;
}

function convertProperties(source: Record<string, unknown>): { properties: Record<string, unknown>; required: string[] } {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [key, value] of Object.entries(source)) {
    const child = convertNode(value);
    if (child.__required === true) {
      required.push(key);
      delete child.__required;
    }
    properties[key] = child;
  }
  return { properties, required };
}

function convertNode(node: unknown): Record<string, unknown> & { __required?: boolean } {
  if (!isRecord(node)) return {};
  const out: Record<string, unknown> & { __required?: boolean } = {};
  for (const [key, value] of Object.entries(node)) {
    // required 在简化规格里是布尔标记，在 JSON Schema 里必须是字符串数组。
    // 两种值都必须在这里吃掉：漏掉 required: false 会把布尔值塞进属性，
    // DeepSeek 的工具 schema 校验会直接拒掉整个请求（false is not of type "array"）。
    if (key === 'required' && typeof value === 'boolean') {
      if (value) out.__required = true;
      continue;
    }
    if (key === 'properties' && isRecord(value)) {
      const { properties, required } = convertProperties(value);
      out.properties = properties;
      if (required.length > 0) out.required = required;
      continue;
    }
    if (key === 'items') {
      const child = convertNode(value);
      delete child.__required;
      out.items = child;
      continue;
    }
    out[key] = value;
  }
  return out;
}

const TYPE_CHECKS: Record<string, (value: unknown) => boolean> = {
  string: (value) => typeof value === 'string',
  integer: (value) => typeof value === 'number' && Number.isInteger(value),
  number: (value) => typeof value === 'number' && Number.isFinite(value),
  boolean: (value) => typeof value === 'boolean',
  object: (value) => isRecord(value),
  array: (value) => Array.isArray(value),
};

/** 只校验本插件真正会写错的几件事：必填、类型、枚举。够用且报错清楚。 */
export function validateAgainstSchema(schema: Record<string, unknown>, args: unknown, path = ''): string[] {
  const problems: string[] = [];
  if (!isRecord(schema) || !isRecord(args)) return problems;

  const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
  for (const key of required) {
    if (args[key] === undefined) problems.push((path === '' ? '' : path + '.') + key + ' is required');
  }

  const properties = isRecord(schema.properties) ? schema.properties : {};
  for (const [key, propSchema] of Object.entries(properties)) {
    const value = args[key];
    if (value === undefined) continue;
    if (!isRecord(propSchema)) continue;
    const label = path === '' ? key : path + '.' + key;
    const type = propSchema.type;
    if (typeof type === 'string') {
      const check = TYPE_CHECKS[type];
      if (check !== undefined && !check(value)) {
        problems.push(label + ' must be ' + type);
        continue;
      }
    }
    if (Array.isArray(propSchema.enum) && !propSchema.enum.includes(value)) {
      problems.push(label + ' must be one of ' + propSchema.enum.join(', '));
    }
    if (type === 'object') {
      problems.push(...validateAgainstSchema(propSchema, value, label));
    }
    if (type === 'array' && Array.isArray(value) && isRecord(propSchema.items)) {
      value.forEach((item, index) => {
        problems.push(...validateAgainstSchema(propSchema.items as Record<string, unknown>, item, label + '[' + index + ']'));
      });
    }
  }
  return problems;
}

/** 产出一个宿主 registry 能吃的工具定义。 */
export function defineLocalTool(spec: ToolSpecLike): Record<string, unknown> {
  if (spec.name === '' || spec.description === '') {
    throw new Error('defineLocalTool: name and description are required');
  }
  const parameters = specToJsonSchema(spec.parameters);
  const outputSchema = specToJsonSchema(spec.output.schema);

  return {
    name: spec.name,
    description: spec.description,
    parameters,
    output: {
      schema: outputSchema,
      render: spec.output.render,
    },
    async execute(args: unknown, exec: unknown) {
      const problems = validateAgainstSchema(parameters, args);
      if (problems.length > 0) {
        throw new ToolArgsError('invalid arguments for ' + spec.name + ': ' + problems.join('; '));
      }
      return spec.execute(args as never, exec);
    },
  };
}
