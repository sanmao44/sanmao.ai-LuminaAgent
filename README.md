<p align="center">
<picture>
  <source media="(max-width: 600px)" srcset="docs/readme/sanmao-compact.jpg">
  <img src="docs/readme/sanmao.jpg" width="100%" alt="SANMAO.AI · 本地优先的中文 AI 创作工作台">
</picture>
</p>

<p align="center">
  <a href="https://github.com/sanmao44/sanmao.ai-LuminaAgent/releases/latest"><strong>下载最新版</strong></a>&ensp; · &ensp;<a href="#快速开始">快速开始</a>&ensp; · &ensp;<a href="#使用指南">使用指南</a>
</p>

**SANMAO.AI** 把多模型对话、图片编辑和视频创作放在同一个工作台。让 Agent 写分镜，在超级画布上连接提示词和参考图，再选一帧生成视频。

[![超级画布中的《逐光》分镜示例，脚本连接暮色和日蚀两张参考图，再汇入月升关键帧](docs/readme/super-canvas.webp)](docs/readme/super-canvas.webp)

<p align="center"><sub>超级画布 ·《逐光》分镜示例 · 点击查看原图</sub></p>

## 快速开始

从 [最新发行版](https://github.com/sanmao44/sanmao.ai-LuminaAgent/releases/latest) 的 **Assets** 下载对应文件。首次启动请保持联网，等待依赖安装和构建完成。

| 系统 | 安装与启动 |
| :--- | :--- |
| **Windows** | 将 **ZIP** 解压到新文件夹，双击 `启动 SANMAO.AI - Windows.cmd`。下次可用蓝色快捷方式。 |
| **macOS** | 打开 **DMG**，将 `SANMAO.AI.app` 拖到「应用程序」后打开。 |
| **Linux** | 下载**源码**并解压。确保已安装 `curl` 和 `tar`，在项目根目录运行 `sh ./start-linux.sh`，保持终端开启。 |

启动完成后，在浏览器打开 [本机工作台](http://127.0.0.1:3210)。

- **先逛一逛**　向主 Agent 或画布助手发送 `/sanmao-docs`，无需配置模型即可查阅内置指南。
- **接入模型**　在「接口服务商」选择平台，填入自己的访问密钥。点击「测试并连接」后，在「模型库」勾选需要的模型。

## 能力概览

| 创作环节 | 工作方式 |
| :--- | :--- |
| **脚本策划** | 在 Agent 中切换模型、检索公开资料、设置定时任务，或通过技能和 MCP 连接已授权的工具。 |
| **分镜设计** | 在超级画布上连接脚本、参考图和生成节点，保留多个版本，复用同一套构图或配色。 |
| **图像与视频** | 局部编辑、扩图或超分，用选中的图片生成视频，在任务记录里查看进度、找回结果。 |
| **作品管理** | 按项目管理画布与素材，用本机快照恢复误操作，换电脑时导出加密备份。 |

工作记录和素材默认保存在本机。使用远程模型时，相关提示词和参考素材会发送给所选服务商。使用外部工具时，按需授予访问权限。

## 使用指南

<details>
<summary><strong>安装与启动</strong> · 平台说明、手动构建、启动器</summary>

### Windows 本机启动

首次解压后双击 `启动 SANMAO.AI - Windows.cmd`。它会在本机生成或刷新带蓝色 Logo 的 `启动 SANMAO.AI - Windows.lnk`。移动文件夹后，再运行一次 `.cmd` 即可修复快捷方式。

启动器会自动：

1. 检查受支持的 Node.js 24.x 或 26.x；新电脑没有兼容版本时，会自动准备应用内 Node.js，不需要手动安装（首次需要联网）
2. 安装/修复 npm 依赖
3. 构建正式版本
4. 固定使用本机端口 `3210`，旧的 `3210～3220` 端口段仅用于清理历史服务
5. 等服务器真的启动后再打开浏览器

首次安装依赖通常需要几分钟：要下载约 800 MB 依赖（其中 FFmpeg 约 29 MB 来自 GitHub）。网速慢时可能要十几分钟甚至更久；安装和构建期间启动器会持续显示已用时间和进度，下载阶段没有输出属正常现象。检测到官方源较慢时，启动器会自动改用国内镜像（npmmirror）下载依赖；如需强制只用官方源，可在启动前设置环境变量 `SANMAO_NO_MIRROR=1`。

### macOS 启动

通过 DMG 安装后，从「应用程序」打开 `SANMAO.AI.app`。如果使用 ZIP 或源码版，也可以双击项目目录下的 `启动 SANMAO.AI - macOS.command`。

如果 ZIP 或源码版提示没有执行权限，在项目目录运行以下命令。

```bash
chmod +x '启动 SANMAO.AI - macOS.command' 'SANMAO.AI.app/Contents/MacOS/SANMAO.AI'
```

### 手动启动

使用 Node.js 24.x 或 26.x。在项目根目录运行以下命令。

```bash
npm install
npm run build
npm start
```

`npm start` 调用当前平台的正式启动器。启动器会读取共享中转配置，并在服务需要公网媒体地址时启动本机备用通道及恢复监视；不要用裸 `next start` 代替它。开发调试仍可运行 `npm run dev`。

启动后访问 [http://127.0.0.1:3210](http://127.0.0.1:3210)。

### 启动器说明

- 本机组件会在需要时自动准备并保存到应用数据目录：启动器负责 Node.js、npm 依赖和 FFmpeg；首次视频下载会自动准备 `yt-dlp`；首次 HyperFrames 渲染会自动准备匹配版本的 Chromium；首次 Office 转 PDF 会自动准备 LibreOffice。只需启动应用并使用对应功能，无需自行搜索、下载或配置这些工具。首次准备需要网络和相应磁盘空间。
- 模型服务商仍需由每位用户添加自己的 API 地址与密钥；浏览器/MCP 网站登录也需用户在自己的账号中授权。应用不能替用户创建或共享这些个人凭据。
- Windows 与 macOS 安装包通过各自启动器准备本机组件。Linux 当前使用源码启动脚本；Node.js 自动准备需要系统已有 `curl` 和 `tar`，Office 转 PDF 自动展开 LibreOffice 的 Debian 包还需要 `dpkg-deb`，其他 Linux 发行版的可用性取决于系统组件。
- 快捷方式只在本机生成，不会把当前电脑的绝对路径提交到 GitHub。
- 颜色标识：蓝色＝本机启动，绿色＝局域网共享，橙色＝macOS 应用。
- 启动器会自动检查 Node.js 24.x 或 26.x；Windows 沙箱需要 Node.js 24.21.0+ 或 26.8.0+。缺少兼容版本时会准备应用内 Node.js，再安装依赖、构建项目，并固定使用 `3210` 打开浏览器。旧版本曾使用 `3210～3220` 自动选端口，现仅会在清理旧服务时兼容回收，不会再把其他端口作为新的浏览器入口。应用数据库使用 Node.js 内置 `node:sqlite`。
- 检测到已保存并启用的视觉聊天模型、需要公网媒体地址的视频服务，或云端超分连接时，启动入口会按需准备免费的临时 HTTPS 通道（首次使用可能自动下载 Cloudflare 通道组件），不需要服务器、域名、`.env` 或手工配置。没有此类配置时不会下载或启动中转；纯本地任务接口和本机 CLI 保持原有启动行为。
- 依赖只在清单真正变化或缺失时同步，且使用增量安装，不会删除已有 node_modules；发布新版本号不会再触发重装。首次安装会单独获取 FFmpeg 组件（约 29 MB，支持断点续传，GitHub 下载失败时自动改用公共镜像）；如需指定下载源，可在启动前设置环境变量 FFMPEG_BINARIES_URL（ffmpeg-static 自带该开关）。
- 重复双击不会启动第二个后台服务，而是打开已有网页；本地服务不会因为页面暂时不操作、切到后台或电脑从睡眠中恢复而自动退出。请使用“停止 SANMAO.AI”入口停止服务，临时通道也会随服务停止而清理。

</details>

<details>
<summary><strong>模型与接口</strong> · 首次配置、即梦 CLI、API 兼容性</summary>

### 第一次配置

在「接口服务商」完成以下步骤。

1. 选择你使用的平台
2. 中转站或聚合平台粘贴 API 地址；官方平台地址由系统内置
3. 粘贴访问密钥
4. 点击“测试并连接”

协议、模型路径、对话路径、图片接口和鉴权方式会按平台自动配置，不需要填写高级参数。读取完成后会自动跳到“模型库”，直接勾选你要使用的模型。

### 智能助手和图片模型的关系

智能助手根据指令选择对话模型或图片工具。

- 问提示词、问模型、让它分析参考图：调用对话模型
- 明确要求生成新图：Agent 可调用图片生成工具
- 上传参考图并要求修改：Agent 可调用图片编辑工具

因此至少建议选择：

- 1 个对话模型
- 1 个图片模型

### 即梦 CLI 一键安装

安装包内提供跨平台的一键安装入口：

- Windows：双击 `一键安装即梦 CLI - Windows.cmd`
- macOS：双击 `一键安装即梦 CLI - macOS.command`
- Linux：运行 `bash ./scripts/install-jimeng.sh`

安装器会从即梦官方地址下载对应架构的 Canvas CLI，写入当前用户 PATH，并用 `dreamina-canvas --format json version` 完成验证。不需要管理员权限。安装完成后回到“接口服务商”中的即梦卡片，点击“重新检测”，再点击“连接即梦”。如果 macOS 阻止脚本运行，请先在终端执行 `chmod +x '一键安装即梦 CLI - macOS.command'`。

### 通用兼容接口

当前主要按 OpenAI 风格接口调用：

- `GET /models`
- `POST /chat/completions`
- `POST /images/generations`
- `POST /images/edits`

图片修改会先尝试 JSON 形式的参考图输入；如果上游不支持，会自动回退 multipart/form-data。

不同中转平台对“参考图 / 图片编辑 / 自定义尺寸 / 多图数量”的支持可能不同。SANMAO.AI 会把真实接口报错显示出来，不伪造成功结果。

视觉聊天模型接收本地参考图时，应用会通过临时 HTTPS 中转把图片转换成上游可读取的短期签名地址；公网 HTTPS 图片会直接传递。纯文本对话不依赖中转。

### 远程图生视频的本地图片

普通用户直接上传图片即可，应用会自动完成图片压缩和临时中转，不需要编辑 `.env`、配置 HTTPS 或重启应用。外部公网图片 URL 会直接使用，不会重复上传。只有当前视频服务商的接口确实需要公网媒体地址时才会启用中转；原生任务接口和本机 CLI 不会触发它。

如果自动中转服务暂时不可用，任务会在提交远程视频服务商前停止，不会创建无效任务或扣除视频额度；后台会继续尝试恢复，恢复后无需重启应用即可继续。文本和普通图片不受影响。高级用户仍可使用自己的公网媒体地址，具体部署方式见 [`relay/README.md`](relay/README.md) 和 `.env.example`。

### Google Gemini

支持独立 Gemini 服务商配置，并使用 Google 的 OpenAI compatibility 地址调用兼容接口。具体模型是否支持图片生成/修改，仍由该模型和服务端能力决定。

</details>

<details>
<summary><strong>创作工具</strong> · Office 转 PDF、超分、视频下载</summary>

### SANMAO.AI 平台指南

在主 Agent 或超级画布的助手里发送 `/sanmao-docs` 打开目录，也可以输入 `/sanmao-docs 终端执行` 直接查询。技能菜单中可选择「SANMAO.AI 平台指南」。指南随应用分发，关闭联网或尚未配置模型时也可以查询。

### 主 Agent：把 Office 文件转成 PDF

在主 Agent 的同一段对话里，先生成 Word（DOCX）、Excel（XLSX）或 PowerPoint（PPTX），再发送 `把《季度汇报.pptx》转成 PDF`。只有一份可匹配的 Office 文件时，也可以直接说 `导出 PDF`。完成后可在 PDF 卡片上预览或下载，原文件不变。弹窗预览未显示正文时，可点击「在新标签页打开」。重名或来源不明确时不会自动选取。

转换由 **运行 SANMAO.AI 的电脑** 上的 LibreOffice 完成，不发送文件给模型，也不需要安装 CLI-Anything、Python 或额外 MCP。系统找不到 LibreOffice 时，首次导出会自动从 LibreOffice 官方下载源获取适配当前系统的安装包、校验 SHA-256，并安装到当前用户的数据目录；不需要管理员权限、手动下载或配置路径。首次使用需要联网并留出数百 MB 空间，聊天会显示下载和安装进度。无法下载或校验时会明确提示重试，不会生成假文件。

首版只处理当前聊天中由 SANMAO.AI 生成、尚未过期的文件卡片（最多最近 40 个 Office 卡片），不支持普通 Office 上传、超级画布或新建任意 PDF。中文字体、复杂 Excel 打印分页和 PPT 排版取决于宿主机环境，请在正式使用前预览。转换使用独立配置且禁用宏，但不是系统沙箱；不作为面向不可信用户的共用文档转换服务使用。

### SeedVR2-7B 图片超分

SeedVR2-7B 会在模型同步后自动识别为“图片模型 / 超分”。在生成历史或生成结果的图片卡片中点击“超分”，选择 2× 或 4×，即可把当前图片作为输入提交给 SeedVR2-7B。

65535 的注册页本身不包含 API 文档，因此连接地址、超分路径仍以 65535 控制台显示的接口说明为准：

1. 在“接口服务商”选择“65535 聚合接口”，填写控制台提供的 API 根地址和访问密钥。
2. OpenAI 兼容方式使用 `https://api2.65535.space/v1`，图片超分路径为 `/images/edits`。
3. 原生异步方式使用 `https://task-api-1-cn.65535.space`，提交路径为 `/v1/tasks`，查询路径为 `/v1/tasks/{taskId}`。
4. 保存后点击“重新读取模型”，确认 `seedvr2-7b` 显示“超分”标签，并勾选“使用”。

SeedVR2 请求必须传 `size: WIDTHxHEIGHT`，且目标尺寸与原图比例必须完全一致。SANMAO.AI 会先读取原图尺寸，再根据 2×/4× 或目标档位计算精确尺寸，并传递 `seed`、`color_correction`、`resize_method` 和 `response_format=b64_json`。每次只提交一张图片。

### 视频下载技能（可选）

仓库内的 [video-download 技能文档](skills/video-download/SKILL.md) 可在设置的技能管理器中作为本地技能导入。仓库 `skills/` 目录只是模板来源；导入后保存在 `.data/skills`，才会进入 Agent 的技能索引和读取流程。

聊天中明确发送一个公开视频地址并要求“下载”时，Agent 会通过项目内置的
`video_download` 工具调用 `yt-dlp`，将结果保存到项目视频目录，并返回可播放的
项目地址。技能正文只描述流程，下载命令由服务端受控适配器组装，不会执行用户提供的
Shell 或 PowerShell 文本。

下载器会优先读取运行设备已有的代理环境变量，并在 Windows/macOS 上识别启用的系统代理；
代理地址不会写死到项目中。公开视频可直接下载；需要登录的网站须由用户针对当前链接明确指定
浏览器会话后重试。站点删除的视频、付费内容、DRM 内容或当前网络无法访问的站点，仍会返回实际
失败原因。新片场公开作品和 Bilibili 公开单段 BV 视频会优先使用各站点公开媒体接口取得视频流，
再由 yt-dlp 下载；接口不可用时回到 yt-dlp 的站点提取路径。其他站点使用 yt-dlp 的对应提取器，
抖音使用 yt-dlp 官方提取器；当前站点可能要求 fresh cookies，遇到 HTTP 403 时应先在浏览器打开并播放链接，再明确授权本次读取指定浏览器会话后重试。微信视频号分享页目前没有官方 yt-dlp 提取器，GitHub 上常见的抓包、证书安装和流量解密方案不属于项目下载链路；如果用户能提供自己有权访问的直接媒体 URL，仍可按通用地址尝试。支持范围随站点接口、下载器版本和用户当前网络变化，不能保证所有平台或所有链接均可下载。

“使用默认浏览器登录态重试”会先解析系统默认浏览器，再交给 yt-dlp 的官方
`--cookies-from-browser` 机制。Windows 新版 Chrome 的 App-Bound Encryption 可能阻止第三方读取
Cookie；这时优先改用已登录的 Firefox 会话，或由用户用浏览器 Cookie 导出工具导出当前站点的
Netscape cookies.txt。这个限制和排查方式记录在
[yt-dlp issue #10927](https://github.com/yt-dlp/yt-dlp/issues/10927)。项目不会绕过浏览器加密，
也不会自动读取未授权的浏览器会话。

通过项目自带启动器运行时，会在首次启动时自动准备当前系统的
[yt-dlp](https://github.com/yt-dlp/yt-dlp) 下载器，并由服务端验证后调用。用户无需安装
Python、设置 PATH 或输入命令行。下载器保存在当前安装的数据目录 `tools/` 下，换电脑后
由新电脑的启动器自行准备；项目已经通过 `ffmpeg-static` 提供 FFmpeg。正式安装包会把
可写数据放在当前用户数据目录，源码目录仍使用项目内 `.data/`。

首次准备需要访问下载源。若网络或系统策略阻止下载，启动器会提示依赖未就绪，应用仍可启动，
下次启动或实际下载时会重试。此时可将适用于本机系统的 `yt-dlp.exe`（Windows）或
`yt-dlp`（macOS/Linux）放入数据目录的 `tools/` 下，然后重新启动。默认开发版数据目录为
`.data/`；便携版为 `data/`；安装版为系统用户数据目录。也可在 `.env.local` 中设置
`SANMAO_YTDLP_PATH` 或 `YT_DLP_PATH` 指向已有可执行文件。

技能管理器的“已启用”表示 Agent 可使用下载流程；实际下载器仍会在本机验证。下载器无法
准备时会返回明确错误，不会伪造下载结果。

</details>

<details>
<summary><strong>数据管理</strong> · 本地存储、更新、快照与备份</summary>

### 本地数据

服务商/API Key：服务端 `.data/` 目录保存，API Key 使用 AES-256-GCM 加密。执行 `npm run migrate:database` 完成守卫式切换后，`.data/sanmao.sqlite` 是服务端业务数据的主存储，旧 `.data/state.json` 只作为迁移与回滚输入保留。源码运行在 Git 工作树时，切换前服务商配置会自动跟随主工作树的 `.data/state.json` 和 `.data/master.key`，因此不同工作树可以直接共用已保存的服务商与模型；画布、图库、图片、日志和任务等其他本地数据仍按各自工作树隔离。需要自定义位置时可设置 `SANMAO_PROVIDER_CONFIG_DIR`，它优先于自动判断。

浏览器使用 IndexedDB 保存生成历史。清除站点数据或换设备前，请先导出需要保留的内容。

### 更新提醒与完整备份

SANMAO.AI 默认会检查官方仓库的 `update.json`。如果你使用自己的分支或镜像，可在 `.env.local` 中覆盖 `SANMAO_UPDATE_MANIFEST_URL`，例如：

```env
SANMAO_UPDATE_MANIFEST_URL=https://raw.githubusercontent.com/sanmao44/sanmao.ai-LuminaAgent/main/update.json
```

应用启动后会定期检查更新。侧栏会显示当前版本，发现新版本后弹出更新提示；检查失败不会影响本地使用。

网络不稳定时，应用会自动尝试多个下载源。更新清单会并发请求 GitHub、jsDelivr(Fastly/Gcore) 以及国内可达的 raw 加速镜像，取最先成功的结果；安装包优先尝试清单 `mirrorUrls`、`SANMAO_UPDATE_MIRRORS` 以及内置的 `ghfast.top`/`gh-proxy.com` 公共加速，GitHub 官方 Release 保留为备用。安装包下载后仍会强制校验 SHA-256，校验失败不会执行更新。也可以自定义镜像：

```env
SANMAO_UPDATE_MANIFEST_MIRRORS=https://gitee.com/sanmao44/sanmao.ai-LuminaAgent/raw/main/update.json
SANMAO_UPDATE_MIRRORS=https://ghfast.top/https://github.com/sanmao44/sanmao.ai-LuminaAgent/releases/download/vX.Y.Z/SANMAO.AI-X.Y.Z.zip
SANMAO_UPDATE_GITHUB_PROXIES=https://ghfast.top/,https://gh-proxy.com/
```

如果 `update.json` 同时提供可信的 GitHub 源码压缩包地址和 SHA-256：

```json
{
  "latestVersion": "X.Y.Z",
  "releaseUrl": "https://github.com/sanmao44/sanmao.ai-LuminaAgent/releases/tag/vX.Y.Z",
  "projectUrl": "https://github.com/sanmao44/sanmao.ai-LuminaAgent",
  "packageUrl": "https://codeload.github.com/sanmao44/sanmao.ai-LuminaAgent/zip/refs/tags/vX.Y.Z",
  "sha256": "在发布后填写 64 位 SHA-256"
}
```

本地源码运行时，更新提示会显示“后台更新”和“立即更新并重启”：下载包会先校验 SHA-256，然后只替换程序文件，并保留 `.data`、`.env.local`、API Key、历史记录和图片。Docker 环境默认关闭此按钮，应通过更新镜像完成升级。发布清单必须经过 `npm run validate:update` 校验；缺少 `packageUrl` 或有效 SHA-256 时，应用会明确提示清单不完整并阻止不安全更新。

设置页可导出加密 `.sanmao-backup`。**内容备份**不导出保存的接口凭据或 MCP 配置，恢复新版内容备份时保留本机 MCP 配置；**完整备份**可包含主密钥与 MCP 凭据。旧内容备份可能曾写入 MCP 配置。两种备份都需独立密码（至少 12 个字符）；其中的对话、附件和日志也可能含私人信息，请勿公开分享。

本机自动快照每天检查一次，有变化才创建恢复点。新版 v2 快照通常最多滚动保留 3 个点，媒体按内容加密去重，归档和共享媒体块合计默认预算为 8 GiB（可用 `SANMAO_SNAPSHOT_TOTAL_MAX_BYTES` 调整）。超预算时自动快照仍优先保存工作区、配置与任务，并标明跳过的媒体；手动快照不能容纳时会失败，不会静默省略媒体。内容未变时不会重复生成。

恢复目标和恢复前的完整保护点优先于容量预算；旧 v1 归档不会自动删除，引用不可验证时也不会自动裁剪，所以备份目录实占用可能超过预算。快照用于本机误操作恢复，不取代存到其他设备或介质的完整备份。

默认图片目录为 `.data/images`。旧版本项目同级的 `image_generation_records` 会保留读取兼容；确认迁移完成前不要删除旧目录。

</details>

<details>
<summary><strong>共享与部署</strong> · 局域网、Docker、媒体中转</summary>

### Windows 局域网共享

主机和其他设备连接同一个路由器即可（主机接网线、其他设备连 Wi‑Fi 也可以）。在主界面的维护设置或超级画布设置中打开“局域网共享”，首次开启时设置至少 8 位管理员密码；服务重启完成后，设置卡片会显示可访问地址。关闭共享会重启服务并恢复为仅本机访问。

其他设备打开卡片显示的地址并输入管理员密码，即可使用主机上的画布、图库、资产和生成服务。主机需要保持 SANMAO.AI 运行；现有同步约 5 秒更新一次，同时编辑时以后保存的版本会覆盖先保存的版本，不是实时多人协同。管理员密码以当前 Windows 用户可解密的密文保存在 .data/lan-password。局域网模式只建议用于可信家庭或办公网络，不要做公网端口转发。

Windows 只有一个通用启动入口：启动 SANMAO.AI - Windows.lnk 或备用的启动 SANMAO.AI - Windows.cmd。启动时会显示图形进度界面，并自动恢复上次选定的网络模式。

### 管理员保护（可选）

公开部署时建议设置：

```env
SANMAO_ADMIN_PASSWORD=你的后台密码
SANMAO_MASTER_KEY=一段足够长的随机字符串
```

不设置时，本机使用默认不要求管理员登录。

### Docker

```bash
docker compose up -d --build
```

### 部署项目媒体中转服务

需要公网媒体地址的远程视频服务商必须能通过公网 HTTPS 读取图生视频参考图。项目提供独立的通用中转部署包，详见 [`relay/README.md`](relay/README.md)。部署完成后，将中转域名作为发布版本的默认配置；普通用户端无需填写任何地址。原生任务接口和本机 CLI 不会启用中转。

</details>

## 开发与反馈

[更新记录](CHANGELOG.md) · [问题反馈](https://github.com/sanmao44/sanmao.ai-LuminaAgent/issues) · [项目架构](ARCHITECTURE.md) · [开发计划](PLANS.md) · [兼容说明](docs/next-architecture/migration-status.md) · [发布流程](WORKFLOW.md)
