import { performAct } from './act.js';
import type { ActKind, ActRequest } from './act.js';
import { closeSession, openSession, requireSession, waitForLoad, writeScreenshot } from './session.js';
import type { Config } from './session.js';

/**
 * 工具规格刻意做成纯数据 + 纯 handler，不引宿主包：
 * 这样规格本身和 handler 的失败路径都能在 node --test 里直接跑到，
 * 装配层只剩一次 defineTool 包装。
 */
export interface RenderedText {
  type: 'text';
  text: string;
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output: {
    schema: Record<string, unknown>;
    render: (args: unknown, value: never) => RenderedText[];
  };
  execute: (args: never) => Promise<unknown>;
}

function text(value: string): RenderedText[] {
  return [{ type: 'text', text: value }];
}

export const TOOL_NAMES = [
  'isolated_browser_start',
  'isolated_browser_goto',
  'isolated_browser_screenshot',
  'isolated_browser_act',
  'isolated_browser_stop',
] as const;

export function buildToolSpecs(config: Config): ToolSpec[] {
  return [
    {
      name: 'isolated_browser_start',
      description:
        'Start the isolated browser, or navigate it if already running. It is headless and uses its own profile, ' +
        'so it never appears on screen and cannot see the tabs the user has open.',
      parameters: {
        url: { type: 'string', description: 'Initial address; defaults to about:blank.', required: false },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            browser: { type: 'string', required: true },
            port: { type: 'integer', required: true },
            headless: { type: 'boolean', required: true },
            reused: { type: 'boolean', required: true },
            viewport: {
              type: 'object',
              additionalProperties: false,
              required: true,
              properties: {
                width: { type: 'integer', required: true },
                height: { type: 'integer', required: true },
              },
            },
          },
        },
        render: (_args: unknown, value: never) => {
          const v = value as { browser: string; port: number; headless: boolean; reused: boolean; viewport: { width: number; height: number } };
          return text('Isolated browser ready: ' + v.browser + ' on port ' + v.port +
            ' (' + (v.headless ? 'headless' : 'headed') + '), viewport ' +
            v.viewport.width + 'x' + v.viewport.height + (v.reused ? ', reused' : ''));
        },
      },
      async execute(args: never) {
        const input = args as { url?: string };
        const reused = (await import('./session.js')).currentSession() !== undefined;
        const session = await openSession(config, input.url ?? 'about:blank');
        return {
          browser: session.version,
          port: session.port,
          headless: config.headless !== false,
          reused,
          viewport: session.viewport,
        };
      },
    },
    {
      name: 'isolated_browser_goto',
      description: 'Navigate the isolated browser to an address and wait for the page to finish loading.',
      parameters: {
        url: { type: 'string', description: 'Absolute http(s) or data: address.', required: true },
        timeoutMs: { type: 'integer', description: 'Load timeout in milliseconds, defaults to 15000.', required: false },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            url: { type: 'string', required: true },
            title: { type: 'string', required: true },
          },
        },
        render: (_args: unknown, value: never) => {
          const v = value as { url: string; title: string };
          return text('Loaded ' + v.url + ' — title: ' + v.title);
        },
      },
      async execute(args: never) {
        const input = args as { url: string; timeoutMs?: number };
        const session = requireSession();
        const timeout = Math.max(1000, Math.min(120000, input.timeoutMs ?? 15000));
        const navigation = await session.page.send<{ errorText?: string }>('Page.navigate', { url: input.url });
        if (navigation.errorText !== undefined && navigation.errorText !== '') {
          throw new Error('navigation failed: ' + navigation.errorText);
        }
        await waitForLoad(session.page, timeout);
        const info = await session.page.send<{ result: { value?: unknown } }>('Runtime.evaluate', {
          expression: 'JSON.stringify({ url: location.href, title: document.title })',
          returnByValue: true,
        });
        const parsed = JSON.parse(String(info.result.value ?? '{}')) as { url?: string; title?: string };
        return { url: parsed.url ?? input.url, title: parsed.title ?? '' };
      },
    },
    {
      name: 'isolated_browser_screenshot',
      description:
        'Capture the isolated browser viewport to a PNG file and return its path, size and byte count. ' +
        'Use it to prove what the page really shows after an action.',
      parameters: {
        fullPage: { type: 'boolean', description: 'Capture the whole scrollable page. Defaults to false.', required: false },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            path: { type: 'string', required: true },
            width: { type: 'integer', required: true },
            height: { type: 'integer', required: true },
            bytes: { type: 'integer', required: true },
            url: { type: 'string', required: true },
          },
        },
        render: (_args: unknown, value: never) => {
          const v = value as { path: string; width: number; height: number; bytes: number };
          return text('Screenshot saved: ' + v.path + ' (' + v.width + 'x' + v.height + ', ' + v.bytes + ' bytes)');
        },
      },
      async execute(args: never) {
        const input = args as { fullPage?: boolean };
        const session = requireSession();
        const shot = await session.page.send<{ data: string }>('Page.captureScreenshot', {
          format: 'png',
          captureBeyondViewport: input.fullPage === true,
        });
        const buffer = Buffer.from(shot.data, 'base64');
        const target = writeScreenshot(config, buffer);
        const info = await session.page.send<{ result: { value?: unknown } }>('Runtime.evaluate', {
          expression: 'JSON.stringify({ w: innerWidth, h: innerHeight, url: location.href })',
          returnByValue: true,
        });
        const parsed = JSON.parse(String(info.result.value ?? '{}')) as { w?: number; h?: number; url?: string };
        return {
          path: target,
          width: parsed.w ?? session.viewport.width,
          height: parsed.h ?? session.viewport.height,
          bytes: buffer.length,
          url: parsed.url ?? '',
        };
      },
    },
    {
      name: 'isolated_browser_act',
      description:
        'Perform one action inside the isolated browser: click, type, key, scroll or waitFor. ' +
        'Target an element by CSS selector, or by x/y viewport coordinates.',
      parameters: {
        kind: {
          type: 'string',
          description: 'click | type | key | scroll | waitFor',
          required: true,
          enum: ['click', 'type', 'key', 'scroll', 'waitFor'],
        },
        selector: { type: 'string', description: 'CSS selector of the target element.', required: false },
        x: { type: 'integer', description: 'Viewport x when no selector is given.', required: false },
        y: { type: 'integer', description: 'Viewport y when no selector is given.', required: false },
        text: { type: 'string', description: 'Text to insert (kind=type).', required: false },
        key: { type: 'string', description: 'Key name such as Enter or Escape (kind=key).', required: false },
        deltaY: { type: 'integer', description: 'Scroll distance in pixels (kind=scroll).', required: false },
        timeoutMs: { type: 'integer', description: 'Wait timeout (kind=waitFor), defaults to 5000.', required: false },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            detail: { type: 'string', required: true },
          },
        },
        render: (_args: unknown, value: never) => {
          const v = value as { detail: string };
          return text(v.detail);
        },
      },
      async execute(args: never) {
        const input = args as {
          kind: ActKind;
          selector?: string;
          x?: number;
          y?: number;
          text?: string;
          key?: string;
          deltaY?: number;
          timeoutMs?: number;
        };
        const session = requireSession();
        const request: ActRequest = {
          kind: input.kind,
          selector: input.selector,
          x: input.x,
          y: input.y,
          text: input.text,
          keyName: input.key,
          deltaY: input.deltaY,
          timeoutMs: input.timeoutMs,
        };
        return performAct(session.page, request);
      },
    },
    {
      name: 'isolated_browser_stop',
      description: 'Stop the isolated browser and delete its temporary profile.',
      parameters: {},
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            stopped: { type: 'boolean', required: true },
            port: { type: 'integer', required: true },
          },
        },
        render: (_args: unknown, value: never) => {
          const v = value as { stopped: boolean; port: number };
          return text(v.stopped ? 'Isolated browser stopped (port ' + v.port + ')' : 'No isolated browser was running');
        },
      },
      async execute() {
        return closeSession();
      },
    },
  ];
}
