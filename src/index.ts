import type { Context } from './context.js';
import type { Config } from './session.js';
import { buildToolSpecs } from './tool-specs.js';
import { defineLocalTool } from './tool-def.js';

// 插件行 id 与 cordis.patch.yml 里的一致；改名要两处一起改。
export const name = 'dsh-isolated-browser';
export const inject = ['tools'];

export type { Config } from './session.js';
export { buildToolSpecs, TOOL_NAMES } from './tool-specs.js';
export { defineLocalTool, specToJsonSchema, validateAgainstSchema, ToolArgsError } from './tool-def.js';

export function apply(ctx: Context, config: Config = {}): void {
  if (config.enabled === false) return;
  for (const spec of buildToolSpecs(config)) {
    ctx.tools.register(defineLocalTool(spec));
  }
}

export default { name, inject, apply };
