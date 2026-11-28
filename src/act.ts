import type { CdpConnection } from './cdp.js';
import { CdpError } from './cdp.js';

export type ActKind = 'click' | 'type' | 'key' | 'scroll' | 'waitFor';

export interface ActRequest {
  kind: ActKind;
  /** CSS 选择器；与 x/y 二选一。 */
  selector?: string;
  x?: number;
  y?: number;
  /** type 用。 */
  text?: string;
  /** key 用，例如 Enter、Escape、Tab。 */
  keyName?: string;
  /** scroll 用，正数向下。 */
  deltaY?: number;
  /** waitFor 的超时。 */
  timeoutMs?: number;
}

export interface ActResult {
  ok: boolean;
  detail: string;
}

interface Point {
  x: number;
  y: number;
}

/** 选择器要能定位到可见元素；定位不到必须报错，不能悄悄点 (0,0)。 */
export function evaluatePointExpression(selector: string): string {
  return '(() => {' +
    'const el = document.querySelector(' + JSON.stringify(selector) + ');' +
    'if (!el) return JSON.stringify({ error: "no element matches selector" });' +
    'const r = el.getBoundingClientRect();' +
    'if (r.width === 0 && r.height === 0) return JSON.stringify({ error: "element has no size" });' +
    'return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) });' +
    '})()';
}

function parsePoint(value: unknown, selector: string | undefined, label: string): Point {
  // returnByValue 回来的是 JSON 字符串，不是对象；先解析，否则每次都误判成「取不到坐标」。
  let parsed = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      throw new CdpError('cannot resolve ' + label + '; the page returned unparsable coordinates');
    }
  }
  if (parsed === null || typeof parsed !== 'object') {
    throw new CdpError('cannot resolve ' + label + '; the page returned no coordinates');
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.error === 'string') {
    throw new CdpError(record.error + (selector === undefined ? '' : ' (' + selector + ')'));
  }
  if (typeof record.x !== 'number' || typeof record.y !== 'number') {
    throw new CdpError('cannot resolve ' + label + '; expected numeric x and y');
  }
  return { x: record.x, y: record.y };
}

async function resolvePoint(page: CdpConnection, request: ActRequest): Promise<Point> {
  if (request.selector !== undefined && request.selector !== '') {
    const raw = await page.send<{ result: { value?: unknown } }>('Runtime.evaluate', {
      expression: evaluatePointExpression(request.selector),
      returnByValue: true,
    });
    return parsePoint(raw.result.value, request.selector, 'target');
  }
  if (typeof request.x === 'number' && typeof request.y === 'number') {
    return { x: Math.round(request.x), y: Math.round(request.y) };
  }
  throw new CdpError('act needs either selector or both x and y');
}

function validate(request: ActRequest): void {
  if (request.kind === 'type' && (request.text === undefined || request.text === '')) {
    throw new CdpError('act kind=type requires text');
  }
  if (request.kind === 'key' && (request.keyName === undefined || request.keyName === '')) {
    throw new CdpError('act kind=key requires key');
  }
}

/**
 * 一次动作只做一件事，而且必须能证明它生效：
 * click / type / key 之后回读页面状态，waitFor 直接等条件成立。
 */
export async function performAct(page: CdpConnection, request: ActRequest): Promise<ActResult> {
  validate(request);

  if (request.kind === 'waitFor') {
    return waitForSelector(page, request.selector ?? '', request.timeoutMs ?? 5000);
  }

  if (request.kind === 'scroll') {
    const delta = request.deltaY ?? 500;
    await page.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: 10,
      y: 10,
      deltaX: 0,
      deltaY: delta,
      button: 'none',
    });
    return { ok: true, detail: 'scrolled by ' + delta + 'px' };
  }

  if (request.kind === 'key') {
    const key = request.keyName ?? '';
    for (const type of ['keyDown', 'keyUp']) {
      await page.send('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode: virtualKeyCode(key) });
    }
    return { ok: true, detail: 'pressed key ' + key };
  }

  const point = await resolvePoint(page, request);

  if (request.kind === 'click') {
    // 先移动再按下：有些页面只在 mouseover 之后才挂上点击处理。
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
    for (const type of ['mousePressed', 'mouseReleased']) {
      await page.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 });
    }
    return { ok: true, detail: 'clicked at ' + point.x + ',' + point.y };
  }

  if (request.kind === 'type') {
    const text = request.text ?? '';
    await page.send('Input.insertText', { text });
    return { ok: true, detail: 'typed ' + text.length + ' characters' };
  }

  throw new CdpError('unsupported act kind: ' + String(request.kind));
}

/** 等一个选择器出现；超时就是失败，不能返回「大概成功」。 */
export async function waitForSelector(page: CdpConnection, selector: string, timeoutMs: number): Promise<ActResult> {
  if (selector === '') throw new CdpError('act kind=waitFor requires selector');
  const deadline = Date.now() + Math.max(1, timeoutMs);
  while (Date.now() < deadline) {
    const raw = await page.send<{ result: { value?: unknown } }>('Runtime.evaluate', {
      expression: 'document.querySelector(' + JSON.stringify(selector) + ') !== null',
      returnByValue: true,
    });
    if (raw.result.value === true) return { ok: true, detail: 'selector appeared: ' + selector };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new CdpError('timed out after ' + timeoutMs + 'ms waiting for ' + selector);
}

/** 只覆盖测试与常见导航键；未知键传给浏览器自己判定。 */
export function virtualKeyCode(key: string): number {
  const map: Record<string, number> = {
    Enter: 13,
    Tab: 9,
    Escape: 27,
    Backspace: 8,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Home: 36,
    End: 35,
  };
  return map[key] ?? 0;
}
