import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserVersion } from './cdp.js';

/**
 * 浏览器可执行文件的候选位置只写系统级的通用安装位，不写死任何用户目录。
 * 部署方要自备浏览器时用 config.browserPath 覆盖，这里只负责「大多数机器能找到」。
 */
const CANDIDATES: ReadonlyArray<string> = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];

/** 按候选表找第一个存在的；都没有就返回 undefined，让调用方给出可操作的报错。 */
export function findBrowserExecutable(override?: string): string | undefined {
  if (override !== undefined && override !== '') return existsSync(override) ? override : undefined;
  for (const candidate of CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/** 从给定端口往上找第一个能绑上的，避免和用户自己的调试端口撞车。 */
export function pickFreePort(start: number, host = '127.0.0.1'): Promise<number> {
  return new Promise((resolve, reject) => {
    const attempt = (port: number, tries: number): void => {
      if (tries <= 0) {
        reject(new Error('no free port in range starting at ' + start));
        return;
      }
      const server = createServer();
      server.once('error', () => attempt(port + 1, tries - 1));
      server.once('listening', () => {
        server.close(() => resolve(port));
      });
      server.listen(port, host);
    };
    attempt(start, 50);
  });
}

export interface LaunchOptions {
  executable: string;
  port: number;
  userDataDir: string;
  /** 视口尺寸；无头模式下这就是截图尺寸。 */
  viewport: { width: number; height: number };
  headless: boolean;
  startUrl: string;
}

export interface Launched {
  child: ChildProcess;
  port: number;
  userDataDir: string;
  /** true 表示这个临时目录由本插件创建，停止时应当删掉。 */
  temporaryProfile: boolean;
}

export function makeTempProfile(): string {
  return mkdtempSync(join(tmpdir(), 'dsh-isolated-browser-'));
}

export function removeProfile(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // 删不掉不是错误：可能还有句柄没释放，下次启动会换一个新目录。
  }
}

export function launchArgs(options: LaunchOptions): string[] {
  const args = [
    '--remote-debugging-port=' + options.port,
    '--user-data-dir=' + options.userDataDir,
    '--window-size=' + options.viewport.width + ',' + options.viewport.height,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate',
    // 独立实例不应该被上一次崩溃的恢复气泡挡住。
    '--hide-crash-restore-bubble',
  ];
  if (options.headless) args.push('--headless=new', '--disable-gpu');
  args.push(options.startUrl);
  return args;
}

/** 起进程并等 CDP 真的应声；只等到进程存在是不够的，端口打开才算数。 */
export async function launchBrowser(options: LaunchOptions, timeoutMs = 20000): Promise<Launched> {
  const child = spawn(options.executable, launchArgs(options), { stdio: 'ignore', windowsHide: true });
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error('browser exited immediately with code ' + child.exitCode + '; check config.browserPath');
    }
    try {
      await browserVersion(options.port);
      return {
        child,
        port: options.port,
        userDataDir: options.userDataDir,
        temporaryProfile: !existsSync(join(options.userDataDir, 'dsh-keep')),
      };
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  try {
    child.kill();
  } catch {
    // 已经死了就没什么可杀的。
  }
  throw new Error('browser CDP endpoint did not come up on port ' + options.port + ': ' + String(lastError));
}

export function stopBrowser(child: ChildProcess | undefined, userDataDir: string, temporary: boolean): void {
  if (child !== undefined && child.exitCode === null) {
    try {
      child.kill();
    } catch {
      // 进程可能已经退出，忽略。
    }
  }
  if (temporary) removeProfile(userDataDir);
}
