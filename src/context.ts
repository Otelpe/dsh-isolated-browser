/** 本插件只用到宿主的工具注册与日志，其余一概不依赖。 */
export interface LoggerLike {
  warn?: (message: string) => void;
  info?: (message: string) => void;
}

export interface ToolsRegistry {
  register(tool: unknown): void;
}

export interface Context {
  tools: ToolsRegistry;
  logger?: LoggerLike;
}
