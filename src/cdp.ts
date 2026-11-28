/**
 * 一个只够用的 CDP 客户端。
 *
 * 不引第三方依赖的理由：这个插件的全部价值在于「不碰用户窗口」，
 * 多一个依赖就多一层升级风险；CDP 只是一条 WebSocket 上的 JSON RPC，够用。
 */

export interface CdpTarget {
  id: string;
  type: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

export class CdpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CdpError';
  }
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/** 连到某个 target（页面）或 browser 级的 WebSocket 端点。 */
export class CdpConnection {
  private readonly socket: WebSocket;
  private nextId = 0;
  private readonly pending = new Map<number, Pending>();
  private readonly opened: Promise<void>;

  constructor(url: string) {
    if (typeof WebSocket === 'undefined') {
      throw new CdpError('this runtime has no global WebSocket; Node 22 or newer is required');
    }
    this.socket = new WebSocket(url);
    this.opened = new Promise<void>((resolve, reject) => {
      this.socket.addEventListener('open', () => resolve());
      this.socket.addEventListener('error', () => reject(new CdpError('cannot open CDP socket: ' + url)));
    });
    this.socket.addEventListener('message', (event: MessageEvent) => {
      const data = typeof event.data === 'string' ? event.data : '';
      if (data === '') return;
      let message: { id?: number; result?: unknown; error?: { message?: string } };
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (typeof message.id !== 'number') return;
      const slot = this.pending.get(message.id);
      if (slot === undefined) return;
      this.pending.delete(message.id);
      if (message.error !== undefined) slot.reject(new CdpError(message.error.message ?? 'CDP error'));
      else slot.resolve(message.result);
    });
  }

  async send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    await this.opened;
    const id = ++this.nextId;
    const promise = new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
    });
    this.socket.send(JSON.stringify({ id, method, params }));
    return promise;
  }

  close(): void {
    for (const [, slot] of this.pending) slot.reject(new CdpError('connection closed'));
    this.pending.clear();
    try {
      this.socket.close();
    } catch {
      // 关不关得掉都不影响调用方；进程退出时会一起收掉。
    }
  }
}

/** CDP 的 HTTP 面只用来发现 target 和读版本。 */
export async function fetchJson(url: string, timeoutMs = 5000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new CdpError('CDP endpoint returned HTTP ' + response.status + ': ' + url);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function listTargets(port: number): Promise<CdpTarget[]> {
  const value = await fetchJson('http://127.0.0.1:' + port + '/json/list');
  if (!Array.isArray(value)) throw new CdpError('unexpected /json/list payload');
  return value as CdpTarget[];
}

export async function browserVersion(port: number): Promise<{ Browser: string; webSocketDebuggerUrl: string }> {
  const value = await fetchJson('http://127.0.0.1:' + port + '/json/version');
  if (value === null || typeof value !== 'object') throw new CdpError('unexpected /json/version payload');
  const record = value as Record<string, unknown>;
  return {
    Browser: typeof record.Browser === 'string' ? record.Browser : 'unknown',
    webSocketDebuggerUrl: typeof record.webSocketDebuggerUrl === 'string' ? record.webSocketDebuggerUrl : '',
  };
}
