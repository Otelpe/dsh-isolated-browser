import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CdpConnection, browserVersion, listTargets } from './cdp.js';
import type { CdpTarget } from './cdp.js';
import {
  findBrowserExecutable,
  launchBrowser,
  makeTempProfile,
  pickFreePort,
  stopBrowser,
} from './browser.js';
import type { Launched } from './browser.js';

export interface Config {
  /** 设成 false 时不注册任何工具。 */
  enabled?: boolean;
  /** 浏览器可执行文件；留空按常见安装位置探测。 */
  browserPath?: string;
  /** 起始调试端口；留空从 9223 起找空闲端口。 */
  port?: number;
  /** 固定的 profile 目录；留空每次用临时目录，停止时删掉。 */
  profileRoot?: string;
  viewport?: { width?: number; height?: number };
  /** 截图落盘目录；留空用系统临时目录。 */
  screenshotDir?: string;
  /** 有头模式（会给用户开一个窗口，只在调试时用）。 */
  headless?: boolean;
}

export interface Session {
  browser: CdpConnection;
  page: CdpConnection;
  targetId: string;
  port: number;
  version: string;
  launched: Launched;
  viewport: { width: number; height: number };
}

/** 一个进程只维护一个隔离浏览器；多开会和用户自己的浏览器抢端口，收益也不大。 */
let current: Session | undefined;

export function currentSession(): Session | undefined {
  return current;
}

/** 测试与停止都用它，避免每个用例都要起真浏览器。 */
export function setSessionForTest(session: Session | undefined): void {
  current = session;
}

export function viewportOf(config: Config): { width: number; height: number } {
  const width = config.viewport?.width ?? 1280;
  const height = config.viewport?.height ?? 800;
  return {
    width: Math.max(320, Math.min(3840, Math.round(width))),
    height: Math.max(240, Math.min(2160, Math.round(height))),
  };
}

export function requireSession(): Session {
  if (current === undefined) {
    throw new Error('no isolated browser is running; call isolated_browser_start first');
  }
  return current;
}

/** 页面 target 只有一个时直接用它，避免每次 start 都堆一个新标签。 */
export function pickPageTarget(targets: CdpTarget[]): CdpTarget | undefined {
  return targets.find((target) => target.type === 'page' && typeof target.webSocketDebuggerUrl === 'string');
}

export async function openSession(config: Config, startUrl: string): Promise<Session> {
  const existing = current;
  if (existing !== undefined) {
    // 已经开着就复用，并把页面导航到目标地址，不重复起进程。
    await existing.page.send('Page.enable');
    await existing.page.send('Page.navigate', { url: startUrl });
    return existing;
  }

  const executable = findBrowserExecutable(config.browserPath);
  if (executable === undefined) {
    throw new Error('no supported browser found; install Edge/Chrome/Chromium or set config.browserPath');
  }
  const port = await pickFreePort(config.port ?? 9223);
  const fixedProfile = config.profileRoot !== undefined && config.profileRoot !== '';
  const userDataDir = fixedProfile ? (config.profileRoot as string) : makeTempProfile();
  if (fixedProfile) mkdirSync(userDataDir, { recursive: true });

  const viewport = viewportOf(config);
  const launched = await launchBrowser({
    executable,
    port,
    userDataDir,
    viewport,
    headless: config.headless !== false,
    startUrl,
  });

  const info = await browserVersion(port);
  const browser = new CdpConnection(info.webSocketDebuggerUrl);
  let pageTarget = pickPageTarget(await listTargets(port));
  if (pageTarget === undefined) {
    const created = await browser.send<{ targetId: string }>('Target.createTarget', { url: startUrl });
    const targets = await listTargets(port);
    pageTarget = targets.find((target) => target.id === created.targetId) ?? pickPageTarget(targets);
  }
  if (pageTarget === undefined || pageTarget.webSocketDebuggerUrl === undefined) {
    stopBrowser(launched.child, userDataDir, !fixedProfile);
    throw new Error('browser started but exposed no page target');
  }

  const page = new CdpConnection(pageTarget.webSocketDebuggerUrl);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  });

  const session: Session = {
    browser,
    page,
    targetId: pageTarget.id,
    port,
    version: info.Browser,
    launched,
    viewport,
  };
  current = session;
  return session;
}

export function closeSession(): { stopped: boolean; port: number } {
  const session = current;
  if (session === undefined) return { stopped: false, port: 0 };
  current = undefined;
  try {
    session.page.close();
    session.browser.close();
  } catch {
    // 连接可能早就断了，收进程才是关键。
  }
  stopBrowser(session.launched.child, session.launched.userDataDir, session.launched.temporaryProfile);
  return { stopped: true, port: session.port };
}

export function screenshotPath(config: Config, stamp = new Date().toISOString()): string {
  const dir = config.screenshotDir !== undefined && config.screenshotDir !== ''
    ? config.screenshotDir
    : join(tmpdir(), 'dsh-isolated-browser-shots');
  mkdirSync(dir, { recursive: true });
  return join(dir, 'shot-' + stamp.replace(/[:.]/g, '-') + '.png');
}

export function writeScreenshot(config: Config, data: Buffer): string {
  const target = screenshotPath(config);
  writeFileSync(target, data);
  return target;
}

/** 等 Page 的 readyState 变成 complete；轮询虽然朴素，但不依赖事件订阅顺序。 */
export async function waitForLoad(page: CdpConnection, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await page.send<{ result: { value?: unknown } }>('Runtime.evaluate', {
      expression: 'document.readyState',
      returnByValue: true,
    });
    if (state.result.value === 'complete') return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('page did not finish loading within ' + timeoutMs + 'ms');
}
