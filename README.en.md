# dsh-isolated-browser

An **off-screen browser** for DeepSeek Harness. Headless, its own profile, driven over the Chrome DevTools Protocol, so:

- no window pops up on your screen and your foreground window keeps focus
- it cannot see the tabs or sessions you have open
- it can still screenshot, click, type and scroll

## Why

Browser automation usually attaches to the browser you are already using: it moves your window and walks your tabs. This plugin runs a different process instead.

It does not run arbitrary Windows desktop software — that needs a VM. This is about web pages only.

## Install

```sh
git clone https://github.com/Otelpe/dsh-isolated-browser.git
dsh plugin --profile <profile> add ./dsh-isolated-browser
```

Or point at a local copy:

```sh
dsh plugin --profile <profile> add <this-directory>
```

Restart the Host afterwards. Edge, Chrome or Chromium must be present.

## Five tools

| Tool | Purpose |
|---|---|
| `isolated_browser_start` | Start the instance (optional initial URL); reuses a running one |
| `isolated_browser_goto` | Navigate and wait for the load to finish |
| `isolated_browser_screenshot` | Save the viewport as PNG, return path and size |
| `isolated_browser_act` | One action: click, type, key, scroll or waitFor |
| `isolated_browser_stop` | Stop and delete the temporary profile |

Target by CSS selector or by viewport coordinates. A selector that matches nothing is an error, never a silent click at (0,0).

## Configure

```yaml
- insert:
    - id: dsh-isolated-browser
      name: 'dsh-isolated-browser'
      config:
        browserPath: <optional; auto-detects Edge/Chrome/Chromium>
        port: 9223
        profileRoot: <optional; a temp dir per run when omitted>
        viewport: { width: 1280, height: 800 }
        screenshotDir: <optional; system temp dir when omitted>
        headless: true
```

`profileRoot` is the one choice worth thinking about:

- omitted — a fresh temporary directory per run, deleted on stop. Maximum isolation, no sessions.
- a fixed directory — sign in once and keep it. Convenient, and that profile holds your accounts.

The trade-off is yours to make; the plugin does not make it for you.

## Limits

- Drives only the instance it started; it never attaches to your running browser.
- No anti-detection, no fingerprint spoofing, no CAPTCHA bypass.
- The debugging port is bound to loopback.
- `headless: false` opens a real window, for debugging only.

## Measured

Windows 11 + Edge 158:

- launch to CDP ready: 1018 ms
- one injected click: 21 ms
- screenshot at 900x600: about 6 KB
- page state really changed after the click (screenshot diff plus page text)

## License

MIT
