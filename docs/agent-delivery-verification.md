# Agent 交付验收与中断恢复

## 怎样判断任务完成

以一次 AgentRun 为单位区分工具调用成功、得到可查看的产物和满足验收条件。普通问答不额外启动浏览器或项目测试。下表只适用于已接入的执行路径。

| 任务 | 用什么核对 | 出现问题时 |
| --- | --- | --- |
| 项目终端与普通 MCP 续轮 | 依据目标和验收条件识别测试、构建、类型检查、lint 或一般验证。以实际命令、回执和退出码为准 | 修改后撤销旧检查。修复命令成功后，仍要重新运行之前失败的检查。超过预算、回执冲突或没有进展时停止 |
| 文件与支持的远端写入 | 用同一服务读回目标。对完整文本计算 SHA-256，保留首尾空白和换行。远端对象核对资源、标识和受支持的写入字段 | 局部读取和无关查询无法通过。原子编辑由文件适配器读回。移动已有待核对文件时，未完成的内容检查跟随新路径 |
| 需要联网搜索的任务 | 搜索服务先重试和回退，再核对来源链接及外部检索服务返回的日期、相关性覆盖情况 | 无可用链接、没有符合时间范围的来源或低相关检索中没有高质量结果时，保留可展示的候选线索，标记验收失败并停止依赖这些资料的文件生成。部分匹配时允许依据已有信息回答并提示模型说明限制。尚未对每条陈述独立核实 |
| 直接生成 HTML 文件 | 检查文档结构，在本机浏览器的离线预览中捕获脚本异常和空白画面。动画抽取三帧检查变化，简单平移另行检查方向，画面交给本地视觉模型核对 | 发现明确缺陷后允许一次定向修复，重新检查修复稿。持续出错时不打包。浏览器不可用或结论不确定时保留候选稿 |
| 主聊天独立单图 | 检查解码、尺寸、指定比例和画面与需求的匹配情况。报告绑定对应图片 | 比例不符时可生成中心裁切副本并重新检查，保留原图。明确失败或无法确认时保留候选图，不自动再次付费生成 |
| 桌面、浏览器操作和工作区文件交付 | 沿用各自的输入、操作后观察、文件清单等完成条件 | 已识别的未完成状态通过同一响应字段反馈。未覆盖的交互仍需专用检查 |

主聊天单图和直接生成的 HTML 候选稿可在对话中查看。缺少验收证据时不自动复制到项目目录。图库留存、手动下载与项目交付各自独立。批量生图、画布单图、Office 文件和音视频仍有各自的交付规则。

### 动画验收示例

用户要求「画一个向右移动的红色圆形」时，浏览器采集三帧。对于简单的单主体平移，系统检查主体是否完整可见、两次位移方向是否一致、对齐后的形状和颜色是否稳定。方向符合时，本地模型再对中间帧核对红色圆形。连续两次反向移动会触发定向修复。无法稳定追踪时，系统保留候选稿。复合动作和复杂场景仍由多帧视觉抽检处理。

## 结果与恢复

- JSON 和 SSE 最终结果可同时包含 `resultState = partial` 与 `verificationGap`。有验收缺口的托管任务按 `failed` 结算，客户端仍能显示候选稿。可选 ZIP 打包失败也可能是 `partial`，不能仅凭该字段推断验收失败。
- `verificationSummary` 仅展示检查分类、计数和回执是否存在不确定性。它与检查点序号绑定，过期记录会提示用户。恢复时清除历史摘要并重新验证，禁止用摘要授权或替代当前执行证据。
- 进程内暂停保留本次执行。进程重启后，只有具备可恢复输入和安全检查点的请求才可显式恢复。曾执行写入的请求，即使最后一步是读取，也不能据此重放整轮。
- 对符合条件的已保存图片，恢复时仅核对原文件摘要并继续交付。文件被替换或缺少可靠回执时拒绝交付，不重新请求服务商。等待审批、取消和服务商受理状态不明保留各自的处理方式。

### 修复后只复测，不重做修复

对主聊天中明确要求修复并运行单个检查的小型独立项目，若首个命令确实以非零退出码失败、紧接的一次修复有成功回执、唯一未完成项是原检查，系统会记录与修复检查点绑定的专用回执。模型在提示后仍停在“已修好”时，平台可自行再做一次只读检查。服务恰好在保存修复回执后、复测前中断时，可显式选择“只复测，不重做修复”。恢复不重放原请求，也不重新调用模型。恢复抢占后回执即被消费，第二次中断不凭旧回执重跑。

- 仅支持项目根目录的 `node check.cjs`、`node verify.mjs` 等固定脚本（文件名 `check`、`verify`、`validate`；扩展名 `.js`、`.mjs`、`.cjs`），不带命令参数。组合命令、额外交付条件、用户追加引导、工具结果不明或检查点已前进均不提供此项恢复。
- 全访问策略、终端工具许可与精确项目根授权必须仍有效。沙箱禁止联网，项目只读。检查脚本在修复中不能被修改；修复前后项目内容必须有变化，复测前后都要与修复后的摘要相符。指纹只覆盖可完整读取的独立小工程：最多 128 个条目、总计 2 MiB、子目录深度 5、扫描预算 1.5 秒；隐藏项、链接、`node_modules` 或不支持的文件都会放弃这条快捷路径，而不是跳过它们后认定安全。
- 退出码 0 只说明该脚本通过；并不保证检查覆盖全部需求。失败、内容漂移或授权变化会保留修复但不交付为已验收。普通多步骤任务继续沿用工具循环、预算和人工核对边界。

## 实现位置

- `packages/contracts/agent-plan.ts` 与 `agent-html-review.ts` 定义验收状态、摘要和浏览器评审接口。
- `packages/agent-core/delivery-verification.ts` 维护单次工具循环的待验收项。`apps/api/agent-execution.ts` 决定何时补查，并复用既有工具权限与预算。
- `apps/api/agent-html-verification.ts` 处理 HTML 判定和超时。`lib/agent/html-review.ts` 通过 `puppeteer-core` 调用本地浏览器，`lib/creative-review/local-vision.ts` 使用本地权重。可分别通过 `HYPERFRAMES_BROWSER_PATH` 与 `SANMAO_CREATIVE_REVIEW_MODEL_DIR` 指定现有安装。
- `packages/tool-runtime` 接收文件与图片的真实回执。`apps/api/agent-assistant-runs.ts` 使用已有任务仓储保存检查点与展示摘要。界面只展示结果和发送控制请求。
- `packages/agent-core/project-retest.ts` 判断请求与检查点是否符合复测条件；`apps/api/agent-project-retest.ts` 编排复测；`lib/agent/project-retest-fingerprint.ts` 提供有界内容核对。存储性能与一致性见 [任务历史基准](task-history-performance.md)。

## 回归验证

在仓库根目录执行。浏览器测试需要本机 Chromium 兼容浏览器。项目沙箱集成只对测试创建的临时工程执行命令。

```powershell
node --test tests/agent-delivery-verification.test.mjs tests/agent-execution-recovery.test.mjs tests/agent-assistant-runs.test.mjs tests/agent-html-verification.test.mjs
$env:SANMAO_RUN_AGENT_SANDBOX_LOOP_INTEGRATION = '1'
node --test --test-name-pattern='real project OS sandbox|real browser review and ZIP|project verification gap|standalone chat image|required search without results' tests/agent-route-intent.test.mjs
```

上述集成使用模拟模型回复，浏览器、打包器和启用的 OS 沙箱实际执行。浏览器用例的视觉判定由测试提供，无法替代本地模型实测。`scripts/smoke-agent-image-resume.mjs` 可在独立 QA 构建上验证真实服务进程中断、回执恢复和拒绝交付被替换的文件。

项目恢复行为测试及独立服务验收（回环模拟模型，实际执行系统沙箱，独立数据目录和动态端口）：

```powershell
node --test tests/agent-project-retest.test.mjs tests/agent-run-pause-button.test.mjs
$env:SANMAO_QA_DIST_DIR = '.next-agent-performance-20261213-qa'
npm run build
node scripts/smoke-agent-project-retest.mjs
```

## 已知边界

命令识别和自然语言目标匹配仍可能漏判。退出码只能证明对应命令的结果。短时抽帧仅核对抽样时间内的画面。方向检查只支持中文明确指定上下左右的简单单主体平移。抽检无法证明整段动作正确、所有控件有效或设计美观。裁切可能改变构图，视觉结论也可能不确定。完整的跨进程多步骤续跑仍需逐步记录可核对的产物、未完成条件和外部操作回执，在恢复时逐项核对并只继续剩余工作。
