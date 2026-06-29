# pi-web-proxy-launcher

一个给 `@agegr/pi-web` 提供更稳定代理支持的 Windows 启动器。

适合这类用户：

- 已经在 `Pi CLI / Codex` 中完成登录
- 想继续使用 `pi-web` 网页界面
- 需要让请求走本机代理
- 希望保留局域网访问能力

## 特点

- 复用现有 `Pi CLI / Codex` 登录状态
- 为 `pi-web` 注入明确的代理环境变量
- 提供双击即可启动的 Windows 脚本
- 支持把项目移动到别的位置后继续使用
- 适合作为 GitHub 仓库源码 + Release 压缩包一起发布

## 先说结论

这个项目**不是拿来替代登录流程的**。

最稳的用法是：

1. 先安装并登录 `Pi CLI / Codex`
2. 再使用这个项目启动 `pi-web`

如果你以前直接在 `pi-web` 里登录 GPT Plus 经常失败，推荐改成上面这条流程。

## 快速开始

### 1. 准备环境

请先安装并准备好：

- `Node.js`
- `Pi CLI / Codex`
- 本机代理软件

并确认：

- 你已经完成 `Pi CLI / Codex` 浏览器登录
- 你知道自己电脑上的 **HTTP 代理端口**

### 2. 首次安装

双击：

- `1-首次安装.bat`

### 3. 修改代理配置

双击：

- `5-打开配置文件.bat`

然后修改 `pi-web-proxy.config.json`。

最关键的是 `proxy.url`：

- 必须填 **你自己电脑上的 HTTP 代理端口**
- 不能直接照抄别人的端口

### 4. 启动

双击：

- `2-启动代理版.bat`

浏览器会打开：

```text
http://localhost:30141
```

## 关于代理端口

这一点非常重要。

不同人的代理软件和端口可能不一样，尤其很多人使用的是 Clash 系列代理工具，所以：

- `7890` 是很常见的一个示例
- 但不是所有人都一定是 `7890`
- 也有人使用 `10809`、`20171` 或其他端口

也就是说：

- **Clash 系列常见端口可以参考 `7890`**
- **最终仍然要以你自己电脑里的 HTTP 代理端口为准**

推荐示例配置：

```json
{
  "proxy": {
    "enabled": true,
    "url": "http://127.0.0.1:7890",
    "noProxy": "localhost,127.0.0.1,::1"
  },
  "piWeb": {
    "packageSpec": "@agegr/pi-web@latest",
    "extraArgs": []
  }
}
```

如果端口填错，常见表现会是：

- `fetch failed`
- `Retrying (3/3)…`
- 页面能打开，但消息发不出去

## 常见问题

### 1. 这个项目能放到任意目录吗

通常可以。

前提是：

- 已安装 `Node.js`
- 已登录 `Pi CLI / Codex`
- 配置文件里填的是当前电脑自己的代理端口

### 2. 会不会带上我的登录信息

正常不会。

本仓库不应提交：

- `pi-web-proxy.config.json`
- 任意认证文件、token、cookie、session
- 你用户目录下的登录状态文件

### 3. 如果还是 `fetch failed` 怎么办

先检查：

1. 你是不是已经登录了 `Pi CLI / Codex`
2. 代理软件是不是开着
3. 你填的是不是 **HTTP 代理端口**
4. `pi-web-proxy.config.json` 里的端口是不是你自己的真实端口

然后再双击：

- `4-检测代理和登录.bat`

## 仓库结构

- `src/`：启动与诊断脚本源码
- `launcher.ps1`：主启动脚本
- `1-首次安装.bat` 到 `6-打包分享.bat`：Windows 双击入口
- `pi-web-proxy.config.example.json`：配置模板
- `docs/给别人看的使用说明.txt`：给最终使用者的短说明
- `docs/视频教程口播稿.txt`：视频教程口播稿

## 发布建议

推荐的发布方式：

- GitHub 仓库：放源码
- GitHub Release：上传打包后的 zip

不建议提交：

- `node_modules`
- `pi-web-proxy.config.json`
- 任意认证信息

## License

本项目当前附带 `MIT` 许可证，见 `LICENSE`。
