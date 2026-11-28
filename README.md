# dsh-isolated-browser

给 DeepSeek Harness 一个**跑在屏幕外的浏览器**。它无头、有自己的 profile、走 Chrome DevTools 协议，所以：

- 你屏幕上不会弹出窗口，前台窗口不会被抢
- 它看不见你已打开的标签页和登录态
- 它能截图、点击、打字、滚动——办事能力一样不少

## 为什么要这个

用现有的浏览器自动化去办事，通常连的是**你自己正在用的那个浏览器**：它会翻你的标签、动你的窗口。这个插件相反，它管的是另一个进程。

它不解决「跑任意 Windows 桌面软件」——那需要虚拟机。它只解决网页。

## 装

```sh
git clone https://github.com/Otelpe/dsh-isolated-browser.git
dsh plugin --profile <profile> add ./dsh-isolated-browser
```

或指向已有本地副本：

```sh
dsh plugin --profile <profile> add <本目录>
```

装完重启宿主生效。本机需要 Edge / Chrome / Chromium 之一。

## 五个工具

| 工具 | 作用 |
|---|---|
| `isolated_browser_start` | 起实例（可给初始地址）。已开着就复用并导航 |
| `isolated_browser_goto` | 导航并等加载完 |
| `isolated_browser_screenshot` | 截图存 PNG，返回路径与尺寸 |
| `isolated_browser_act` | 一次动作：click / type / key / scroll / waitFor |
| `isolated_browser_stop` | 关实例、删临时 profile |

动作可以按 CSS 选择器定位，也可以给视口坐标。选择器定位不到会直接报错，不会悄悄点 (0,0)。

## 配

```yaml
- insert:
    - id: dsh-isolated-browser
      name: 'dsh-isolated-browser'
      config:
        browserPath: <可选，留空自动探测 Edge/Chrome/Chromium>
        port: 9223
        profileRoot: <可选，留空每次用临时目录>
        viewport: { width: 1280, height: 800 }
        screenshotDir: <可选，留空用系统临时目录>
        headless: true
```

`profileRoot` 是最值得想清楚的一项：

- 留空 → 每次一个干净临时目录，停止时删掉。最隔离，但**没有登录态**。
- 指到固定目录 → 登录一次长期保留。方便，但那里面就是你的账号。

这是隔离与便利的取舍，插件不替你选。

## 边界

- 只驱动本插件自己起的实例；不连你已在用的浏览器。
- 不做反检测、不伪装指纹、不绕验证码。
- 端口绑在本地回环，只有本机进程能连。
- `headless: false` 会给用户开一个窗口，只在调试时用。

## 已实测

Windows 11 + Edge 158：

- 启动到 CDP 就绪：1018ms
- 注入一次点击：21ms
- 截图 900x600：约 6KB
- 点击后页面状态确实变化（截图对比 + 页面文本）

## 许可

MIT
