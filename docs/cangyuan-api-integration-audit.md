# 沧元算力 API 对照与接入审计

审阅日期：2026-12-18。官方模型目录最近审阅日期：2026-12-17。

## 结论与范围

本次按官方公开文档、模型 manifest 与本地 Provider / Contract / UI / Task 接入逐项对照。模型目录共 302 条：298 条 current、4 条 deprecated。current 分类为视频 179、图片 64、语音合成与识别 28、音乐 15、3D 7、对话 4、通用 Audio 1。

本次复核重点包括新版广场与智能路由、公共模型名、Skill、模型发现、Audio、Speech、Assets、任务轮询，以及图片、视频、音乐、3D 与其余新列出的 API。下文描述的是代码与合同匹配，不代表实时线路或付费生成验收。

## 已匹配的模型与工作流

| 范围 | 官方现状 | 本地匹配 |
| --- | --- | --- |
| 对话 | 4 个 current 公共模型；新版全分组 Key 可由服务端按策略选来源 | 沿用现有 OpenAI-compatible Provider。`model@IDxxxx` 经路由名 Contract 解析并保留在请求模型名中；候选选择只匹配被指定的来源。平台不在本地复制价格排序、线路健康计算或 Key 路由策略。 |
| 图片 | 64 个 current；`midjourney-1k`、`midjourney-2k` 已 deprecated | 本地 current 官方名均有 profile；明确 deprecated 的两项不再可选。当前 77 个本地 profile 中另有 13 个没有出现在 current manifest、也没有被标记 deprecated 的名字；暂时保留，不把目录缺席单独当成下架证明。 |
| 视频 | 179 个 current；`sd15-seedance-2.5`、`sd24-seedance-2.5` 已 deprecated | 本地名覆盖 current 目录 179/179。175 个有参数合同；4 个空合同型号继续禁止提交：`sd15-seedance-2.0-2`、`sd16-seedance-2.5-2`、`sd28-seedance-2.0`、`sd28-seedance-2.0-s`。完整历史边界与模拟矩阵见[视频接入排查记录](./cangyuan-video-integration-audit.md)。 |
| 语音 | 28 个 current，包含 `muse-asr`、`gemini-3.5-transcribe`、`seed-tts-3.0`、`deepseek-tools-tts` 与 `qwen3-tts` | 新增的三种 TTS 型号按公共 Speech 基础合同使用，只发 `model` 与 `input`；不显示或猜测 voice、格式、speed 等型号字段。`muse-asr` 进入任务轮询式转写。`gemini-3.5-transcribe` 按已登记的最小合同只发 `model` 和 multipart `file`。 |
| 音色登记 | `POST /v1/audio/voices` 只对型号页声明可登记的型号调用；返回的 `voice_id` 仅在对应品牌/引擎范围内使用 | 现有登记、列表和朗读流程继续复用；登记名与朗读名保持分离。MiniMax Audio 的登记附加字段仅按该登记型号声明发送。Speech 2.8 HD / Turbo 克隆登记成功时各扣 ¥12；现有 UI 在提交前显示费用、要求授权勾选，并在结果不明时要求先查列表，避免盲目重复登记。登记与生成是不同操作，不能将登记型号当作 TTS 型号。 |
| MiniMax 人声提取 | `minimax-audio-voice-isolator` 使用 `/v1/audio/speech`，结果为可下载音频及 `usage.minutes` / `metadata.duration` | 专用“人声提取”工作流按 `model` + `audio_url` 提交，读取响应返回的成片 URL，再保存和记录用量；不把它混入普通朗读参数。当前工作区的 UI、选择和 Provider 改动沿用现有音频应用与存储边界。 |
| 音乐 | 15 个 current | 沿用 `/v1/music` 与现有创意任务生命周期；未发现需要新增一套音乐任务状态的合同。 |
| 3D | 7 个 current | 沿用 `/v1/3d/generations` 及当前 Tripo / Trellis 能力、素材与任务边界。 |

明确下架的四个公共名已从可用目录排除；Provider 模型同步会跳过这些名，旧记录归一化为不可用，避免被重新启用。相近但不同的规格名仍保留，例如带 `-2` 或 `-3` 后缀的在售型号不因基础名下架而一并删除。

## DeepSeek Tools 与价格同步

官方将以下五项定义为独立 HTTP 工具端点，不是对话模型；路径决定工具类型，请求体不带 `model`：

| 模型标识 | 用途 / 官方端点 | 本地调用入口 |
| --- | --- | --- |
| `deepseek-tools-search` | 网页搜索；`POST /v1/tools/search`，JSON `query` / `count` 等 | Agent 选择支持沧元原生搜索的 DeepSeek 对话模型时，按联网意图调用 Search；用户直接给网页地址时调用 Fetch。搜索后最多再抓取 3 个缺少正文的结果。 |
| `deepseek-tools-fetch` | 抓取公开网页正文；`POST /v1/tools/fetch`，JSON `url` | 复用 Agent 网页搜索与来源读取流程；不把 Fetch 当成聊天模型展示。 |
| `deepseek-tools-ocr` | PDF、Office 文档和图片 OCR；`POST /v1/tools/ocr`，multipart `file` + `purpose` | 服务商设置中的“文档 OCR”入口。选择常规文本或保留版面模式，服务器端读取对应沧元连接的密钥；上传上限 100 MiB。按返回页数计费。 |
| `deepseek-tools-tts` | 文本转语音；`POST /v1/tools/tts`，JSON `text` 等 | 音频工作台的配音入口。限制为 10,000 个计费字符，ASCII 计 1、其他字符计 2；输入计数器按此规则显示。默认 `stella` / WAV，允许 `tide` 与 PCM。 |
| `deepseek-tools-asr` | 语音识别；`POST /v1/tools/asr`，multipart `file` | 音频转写的模型选择器。调用专用 ASR 端点而非通用 `/v1/audio/transcriptions`，只上传文件字段；模型不接受的语言、提示词、temperature 等通用参数不会发送。 |

官方 `GET /api/pricing` 可公开读取模型基础计价方式、计价单位、计价公式、线路挂牌价、分组倍率与来源版本；接口没有推送/WebSocket 或价格变更通知合同。因此本地价格目录在打开时读取，并每分钟轮询本地 API；服务端快照也缓存 1 分钟。官方没有价格推送机制，前后端定时周期错位时，更新通常会在约 1–2 分钟内反映，不能保证秒级同步。来源临时失败时继续显示最近一次成功快照并标记过期。金额按接口提供的币种原样展示，不做汇率转换；接口没有币种字段的基础价会明确标为“币种未标注”。计价公式依赖时长、分辨率、数量或其他请求参数，目录展示公式而不假装能给出统一的最终扣费估算。

以上只证明这些调用路径已经接入及序列化合同受到模拟测试保护；没有用真实沧元 Key 发起 OCR、ASR、TTS 或其他付费生成。

## 路由、发现与素材合同

- 新版广场把公共模型名与线路分开。`model@IDxxxx` 是单次请求的严格单线路指定，不触发自动兜底；服务器回包继续使用公共模型名。普通公共名由全分组通用 Key 和服务端策略选路。
- 四种全局策略、每模型固定/入池/禁用、同计费方式兜底都属于沧元 Key 与服务端配置。本地只保留模型名及临时线路编号，不复制这份服务端策略。
- `/v1/models` 仍用于读取 Key 可见模型。新增公开只读 `GET /api/v1/status` 提供带 30 秒缓存的模型与挂牌线路状态，支持 `model`、`code` 和 `hours` 过滤。当前本地没有把上游来源卡片或线路指标映射到 Provider 模型选择器的产品界面；该状态源也不同于本地 Agent 调用记录。本轮暂不把两种健康数据合并，待有明确的上游线路状态展示入口再接入。
- 图片、视频和音频素材继续遵循公开 HTTPS URL / 已声明上传接口约束；任务完成后使用响应提供的 URL，不拼接 `/content`。涉及真人素材时仅使用模型声明的素材字段。

## 新列出或需区分的 API

| API | 文档状态 | 本地处理 |
| --- | --- | --- |
| `POST /v1/embeddings`、`POST /v1/rerank` | 已列出 | 当前应用没有面向用户的沧元文本向量或重排工作流。图像一致性检查使用本地 embedding 适配器，不等同于此 API；暂不新增无调用方的 Provider 流程。 |
| `POST /v1/moderations` | 已列出 | 当前没有独立的文本审核用例。图片合同中的 `moderation` 参数是具体生图型号参数，不等同于 `/v1/moderations` endpoint。 |
| WebSocket `/v1/realtime` | 已列出 | 当前没有沧元实时语音会话产品路径；不新增闲置连接层。 |
| `GET /api/v1/status` | 已列出，公开脱敏、30 秒缓存 | 已核实合同；由于本地没有 per-listing 状态 UI 与上游状态 owner，本轮记录为待明确产品入口后接入。 |
| `/v1/files*`、`/v1/fine-tunes*` | 官方标注未实现，返回 HTTP 501 | 不添加调用代码或 UI。 |
| 账户信息 API | 可查询账户、令牌与用量 | 不是媒体生成集成所需的合同；本次没有请求账户、密钥或用量数据。 |

官方 Skill 页包含复制/安装 Skill、从 `.env` 读取 Key、先查询 `/v1/models` 及生成前确认等面向使用者的操作建议。这些是第三方页面内容；本次只阅读并比对，没有安装 Skill、读取本地密钥、查询账户或用量，也没有发起付费生成。

## 官方文档冲突与待澄清项

1. **MiniMax 人声提取字段和响应模式冲突。**[型号页](https://ai.cangyuansuanli.cn/docs/models/minimax-audio-voice-isolator)把 `input` 列为必填，并展示任务轮询；[人声提取章节](https://ai.cangyuansuanli.cn/docs/chapters/minimax-voice-isolator)则明确只传 `model` 与 `audio_url`、同一响应直接返回 `audio_url`，并说明使用 `usage.minutes` 计费。型号页的价格摘要还写“/秒”，章节按成片分钟说明费用口径。本地遵循章节内更具体的参数与同步回包合同；费率单位仍待服务方澄清，本地不据此计算预计费用。
2. **Muse ASR 结果示例与通用转写合同冲突。**[Audio API](https://ai.cangyuansuanli.cn/docs/api/audio)将转写文字定义在 `data[].kind = "text"` 的 `data[].text`，分段放在 metadata；[Muse ASR 型号页](https://ai.cangyuansuanli.cn/docs/models/muse-asr)的完成示例却展示 `kind = "audio"` 与 URL。适配器按转写合同读取文字；该型号的实际响应示例需服务方修正或确认。
3. **无参数表不授权推断字段。**`gemini-3.5-transcribe`、`seed-tts-3.0`、`deepseek-tools-tts`、`qwen3-tts` 的详情页没有可用的专属字段合同。对明确支持基础调用的型号只使用公共字段；不根据厂商或相似模型补造参数。

## 验证边界与本次检查结果

模型目录覆盖与参数序列化测试验证本地名称、字段过滤、任务处理和模型选择行为，不验证线路在线状态、真实生成成功率、实际费用或所有路由策略。没有使用用户 Key 进行端到端验收，没有产生付费任务。

- 定向回归：`node --test` 运行转写 UI / Provider、模型选择、图片目录、视频目录 / 参数矩阵、视频发现与路由存储测试，共 **231 项通过，0 项失败**。
- `npm run check`：初次运行时，TypeScript 进程在约 900 MB 堆占用处因内存不足退出。设置 `NODE_OPTIONS=--max-old-space-size=4096` 后，TypeScript 与更新清单校验通过；全量测试 5,127 项通过、66 项失败、13 项跳过，命令因此返回失败。失败包含仍使用已下架别名/旧参数预期的 Cangyuan 媒体测试，以及备份/MCP 和其他现有回归项；价格目录与 DeepSeek Tools 的定向用例通过。由于测试失败，check 链未自动进入 build。
- 单独 `npm run build`：设置 `SANMAO_QA_DIST_DIR=.next-cangyuan-integration-check` 后完成，Next.js 编译、构建时 TypeScript 和静态路由生成通过。
- `git diff --check`：本次最终记录前通过。

以上验证不包含实时线路、真实生成和计费验收。实际自动化检查范围以以上命令结果为准。

## 官方资料

- [官方文档入口](https://ai.cangyuansuanli.cn/docs)
- [官方模型 manifest](https://ai.cangyuansuanli.cn/docs-static/manifest.json)
- [新版广场与智能路由](https://ai.cangyuansuanli.cn/docs/routing)
- [模型命名指南](https://ai.cangyuansuanli.cn/docs/model-selection)
- [Skill 接入](https://ai.cangyuansuanli.cn/docs/skill)
- [模型发现与公开状态](https://ai.cangyuansuanli.cn/docs/api/models)
- [Audio 转写](https://ai.cangyuansuanli.cn/docs/api/audio)
- [Speech 与音色登记](https://ai.cangyuansuanli.cn/docs/api/speech)
- [任务与轮询](https://ai.cangyuansuanli.cn/docs/tasks)
- [账户与素材](https://ai.cangyuansuanli.cn/docs/assets)
- [DeepSeek Tools（Search / Fetch / OCR / TTS / ASR）](https://ai.cangyuansuanli.cn/docs-static/getting-started/chapters/deepseek/deepseek-tools.md)
- [官方实时价格目录 API](https://ai.cangyuansuanli.cn/api/pricing)
