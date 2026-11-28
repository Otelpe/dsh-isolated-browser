# dsh-isolated-browser · 设计文档

状态：**待批准**
日期：2026-11-28
作者：小鲸鱼

## 一句话

给模型一组工具，让它在**屏幕外的独立浏览器**里办事：你不被打扰，它也看不见你已开的标签。

## 为什么是这个，不是虚拟桌面

2026-11-28 实测结论，两条路都试过：

| 方案 | 结果 |
|---|---|
| Windows 独立桌面对象 `CreateDesktop` | 四种访问掩码全部返回 `err=87`（参数无效），未打通 |
| WSL2 + Xvfb | Debian 装好、root 可用，但 `apt` 拉 X11 包反复卡死，未完成 |
| **独立无头浏览器 + CDP** | **打通并实测** |

实测数据（同一台机器）：

- 启动 `msedge --headless=new --remote-debugging-port=<port> --user-data-dir=<独立目录>`
- 通过 CDP `Target.createTarget` 建页、`Page.captureScreenshot` 抓图、`Input.dispatchMouseEvent` 注入点击
- 点击真的改变了页面状态（标题从 `ISOLATED DESKTOP` 变成 `CLICKED`）
- 注入一次点击 **5ms**；从启动到第一张截图 **906ms**
- User-Agent 确认是 `HeadlessChrome`，全程无窗口出现在屏幕上

这项能力解决的是「AI 上网办事会抢我的鼠标、翻我的标签」。它不解决「跑任意 Windows 桌面软件」——那需要虚拟机，不在本插件范围。

## 与已有 Playwright MCP 的关系

这台机器上的 Playwright MCP 连接的是 `--cdp-endpoint http://127.0.0.1:9222`，也就是**用户正在使用的浏览器**。用它办事会动用户的窗口和标签。

本插件连接**另一个**实例：独立端口、独立 `user-data-dir`、无头。两者互补，不冲突。

## 工具设计（四个）

| 工具 | 作用 |
|---|---|
| `isolated_browser_start` | 起一个实例（可选初始 URL、窗口尺寸），返回句柄。已有实例时复用 |
| `isolated_browser_goto` | 当前页导航到某 URL，等加载完 |
| `isolated_browser_screenshot` | 抓当前页成 PNG，附尺寸与耗时 |
| `isolated_browser_act` | 一次动作：`click` / `type` / `key` / `scroll` / `waitFor`，目标可用 CSS 选择器或坐标 |
| `isolated_browser_stop` | 关实例、清临时目录 |

五个动作放在一个 `act` 工具里，是为了减少工具数量、避免模型在五个近似工具之间来回挑。

## 配置

```yaml
- insert:
    - id: dsh-isolated-browser
      name: 'dsh-isolated-browser'
      config:
        # 浏览器可执行文件；省略时自动探测 Edge / Chrome / Chromium
        browserPath: <可选>
        # 调试端口；省略时自动挑一个空闲端口
        port: 9223
        # user-data-dir 根目录；省略时放在系统临时目录下
        profileRoot: <可选>
        # 视口尺寸
        viewport: { width: 1280, height: 800 }
        # 是否允许连接已存在的 CDP 端点（默认 false，只管理自己起的实例）
        attachExisting: false
```

端点可换：Edge / Chrome / Chromium 都走同一套 CDP，插件不绑定某一个。

## 不做什么

- 不碰用户已运行的浏览器实例（除非显式 `attachExisting: true`）。
- 不做持久化登录态：每次可以在新目录里起，用完即弃；要复用就把 `profileRoot` 指到固定目录。
- 不做反检测、不伪装指纹、不绕验证码。
- 不跑非浏览器程序。
- 不做 Web 设置页（第一版）。

## 验收标准

1. `node --test` 覆盖：端口挑选、URL 校验、动作参数校验、CDP 消息构造（纯函数层）。
2. 真机：起实例 → 导航 → 截图 → 注入点击 → 截图，两次截图不同且页面状态确实变化。
3. 真机：全程用户侧无新窗口出现、前台窗口不变。
4. 真机：与端口 9222 上的用户浏览器互不影响（不读它的标签、不改它的页面）。
5. 装进 profile 后工具可用，卸载后无残留。

## 风险与边界

- 无头浏览器对某些依赖真实 GPU/媒体的页面表现不同；必要时可切成有头模式（配置项，第一版不做）。
- 独立 `user-data-dir` 意味着**没有用户已登录的账号**。需要登录的站点要么在隔离实例里单独登一次，要么用 `profileRoot` 指向一个专用目录长期保留。这是隔离的代价，也是它的意义。
- 端口是本地回环，只有本机进程能连。
- 不清理 `profileRoot` 会累积磁盘；`stop` 只清临时目录，固定目录不动。
