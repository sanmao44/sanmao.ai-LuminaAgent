# Canvas Agent 单图本地自检阶段

日期：2026-12-02。基线提交：`1caac7f8`。本阶段交付后暂停，不启动下一阶段。

## 实现与边界

- 单图 Canvas Agent 交付复用 Tool Runtime 图片能力，经现有 Application composition 注入本地评审适配器。
- 规则层检查本地图片、完整解码、尺寸、比例和 SHA-256。只有比例失败时保留原图并生成确定性中心裁切副本，再检查副本。
- 语义层读取规则评审最终产物，与 SHA-256 对齐；单底图编辑才比较最终产物与实际底图。视觉输入第 1 帧为成品，第 2 帧为编辑前参照。
- 已安装 Transformers.js 的固定 DINOv2-small q8 提供整图余弦相似度、同位置图块平均相似度和最低相似区域。0.8 只作未标定参考线，所有参考分维持 unknown，不能触发重绘或证明身份。
- 本地 Qwen 视觉核对保留原始 brief 与逐项观察；超过 30 秒、模型缺失或结构化结果不可用时返回 unknown。独立图片逐张预处理后按原顺序合并网格，避免所装图像预处理器把双图误作同一段时序帧。
- UI 分开显示已确认问题和未标定参考分。不计算总分。
- 自检 fail 保留图片、持久化评审报告、附明确失败文案，不自动再次生成，不产生安全续跑收据。执行任务 succeeded / 工具 ok 只表示文件已交付，不能作为验收通过。
- 普通 Agent 生图继续只做技术检查；批量、多底图编辑、远端或任意本地路径参考不扩展语义比较。

## 架构与禁区

新增 Contract：`packages/contracts/creative-review-image.ts`；向量评分属于 `packages/tool-runtime/image-consistency-capability.ts`；加载、推理及文件访问位于 `lib/creative-review/`。Application 和现有 UI 只做注入、请求接线与展示。保留现有层级和 authority。

没有修改 `app/page.tsx`、既有 Contracts、`lib/providers.ts`、依赖清单、锁文件或已有测试断言。构建生成的 QA 类型路径不提交。没有部署、合并或推送。

## 可复跑验证

```powershell
node --test tests/creative-review-image.test.mjs tests/creative-review-local-vision.test.mjs tests/creative-review-panel.test.mjs tests/tool-runtime-capabilities.test.mjs tests/creative-review-evaluation.test.mjs tests/agent-image-delivery-recovery.test.mjs tests/architecture-enforcement.test.mjs
$env:SANMAO_QA_DIST_DIR = '.next-agent-image-review-qa'
$env:NEXT_TELEMETRY_DISABLED = '1'
npm.cmd run build
# 指向已安装且版本相符的本地目录；运行时不会自动联网下载模型。
$env:SANMAO_CREATIVE_REVIEW_EMBEDDING_MODEL_DIR = Join-Path $env:TEMP 'sanmao-review-weights/dinov2-small-onnx-c2bb04a'
$env:SANMAO_CREATIVE_REVIEW_MODEL_DIR = Join-Path $env:LOCALAPPDATA 'SANMAO.AI/models/qwen3.5-0.8b-onnx-1c0849d'
node scripts/smoke-agent-image-resume.mjs
npm.cmd run check
git diff --check
```

HTTP smoke 使用生产构建、隔离数据和回环供应商，拒绝非测试供应商的外部 fetch。图片响应使用合成像素，不提交真实付费生成；向量和视觉模型用已安装本地权重实跑。它核对评审报告落盘、最终图片和底图哈希、生成调用数、进程重启、所有者隔离及被替换文件的拒绝交付。

## 未完成的验收

| 能力 | 安全 |
| --- | --- |
| DINOv2 只提供实测参考分，阈值未标定。 | 内容安全保持 unknown，未宣称安全通过。 |
| 本机 Qwen 双图探针已进入推理，但超过 30 秒，不能证明可用的逐项判定。 | 人脸区域检测、专用向量与阈值未实现；整图向量不能代替。 |
| 缺少 20 张可追溯 brief 与人工标签，不能宣称准确率 ≥80%。 | 单次合成测试不能证明生产环境安全负向为零。 |
| 缺少 10–20 条真实用户工单的四项指标；完整定向重绘和预算降级不在本阶段内。 | 自检失败产物未获安全可续跑收据，不会自动再次计费。 |

全量检查未通过时，本阶段只作为本地可评审提交，不合并 main、不推送、不发布。回滚使用本阶段单独提交的 git revert，基线保留在 1caac7f8。

## 本次原始验证结果

`npm.cmd run typecheck`，退出码 0：
```text
> tsc --noEmit --incremental false
TYPECHECK_EXIT_CODE=0
```

上文列出的 7 个针对性测试文件，退出码 0：
```text
ℹ tests 87
ℹ pass 86
ℹ fail 0
ℹ skipped 1
TARGETED_EXIT_CODE=0
```
Windows 符号链接权限不足的一项明确跳过，没有按通过计数。单独运行 `node --test tests/architecture-enforcement.test.mjs`：tests 12 / pass 12 / fail 0 / skipped 0，退出码 0。

`$env:SANMAO_QA_DIST_DIR='.next-agent-image-review-qa'; npm.cmd run build`，退出码 0：
```text
✓ Compiled successfully in 63s
BUILD_EXIT_CODE=0
BUILD_ID=7wW4xsw97w3RwyI1iRF_T
```

未设置两个本地模型目录环境变量，运行 `node scripts/smoke-agent-image-resume.mjs`，退出码 0（只核对既有续跑回归路径；默认位置仍可发现本地 Qwen，纯色夹具不会执行语义推理）：
```text
PROMPT_ONLY_HTTP=200 image_provider_calls=0 images=0 text_delivered=true
OWNED_QA_PROCESS_KILLED=true RESTARTED=true pids=25160->45224 before_kill_image_provider_calls=3
RATIO initial=320x320 delivered=320x180 source_unchanged=true repeated_digest_match=true sha256=63739c180e00b4828f82bea64e1eb7bd49dfbc3599d7622c893cb4abba855c19
OWNER_ISOLATION resume_http=404 task_unchanged=true file_unchanged=true
SAVED_IMAGE resume_http=202 status=succeeded download_http=200 same_ref=true same_log=true completed_tools=1 safety=unknown repeat_http=409
UNCONFIRMED replay=manual recovery=needs_review resume_http=409
REPLACED_ARTIFACT status=failed error_code=saved_image_unverifiable images=0 file_unchanged=true
RESTART_DELTAS provider_calls=0 generation_log_writes=0 QA_RESULT=PASS
```

**BLOCKED：设置两个本地模型目录、启用新增双图自检 HTTP 路径的 smoke 未通过。** 修正 Qwen 独立图像预处理并重新构建后，两次测试都退出 1，故停止重试；没有放宽断言。第二次原始输出：
```text
BUILD_ID=7wW4xsw97w3RwyI1iRF_T DATA_PROFILE=isolated PROVIDERS=loopback
PROMPT_ONLY_HTTP=200 image_provider_calls=0 images=0 text_delivered=true
OWNED_NEXT_EXIT_BEFORE_CLEANUP={"exitCode":null,"signalCode":null}
[TypeError: fetch failed] {
  [cause]: Error: read ECONNRESET
  ...
    errno: -4077,
    code: 'ECONNRESET',
    syscall: 'read'
}
HTTP_EXIT_CODE=1
```
清理前子进程尚未报告退出；因此不能声称是进程崩溃、内存不足、外部供应商故障或模型判断错误。底层原因未定位。模块级真实 Qwen 探针记录 modelCalls=1 / inputTokens=498，但在 30000 ms deadline 返回 unknown；它不能代替生产 HTTP 验收。测试只结束自己创建的隔离进程，未重启用户服务。

`npm.cmd run check`，退出码 1（测试失败，未进入该命令的 build 环节；生产构建按上文单独完成）：
```text
ℹ tests 4208
ℹ pass 4198
ℹ fail 5
ℹ skipped 5
ℹ duration_ms 363035.9184
CHECK_EXIT_CODE=1
```
失败位置：`agent-cancel.test.mjs:21`、`agent-intent-ui.test.mjs:25`、`agent-send-button.test.mjs:8`、`artifacts-powerpoint.test.mjs:263`、`conversation-session-normalization.test.mjs`。本次没有修改它们，也没有修改断言来变绿。

本机保留原始日志（系统临时目录）：
- sanmao-agent-local-review-typecheck-final-clean.log
- sanmao-agent-local-review-targeted-verified.log
- sanmao-agent-local-review-architecture.log
- sanmao-agent-local-review-build-verified.log
- sanmao-agent-local-review-resume-regression.log
- sanmao-agent-local-review-http-final.log（修正前双图预处理失败）
- sanmao-agent-local-review-http-verified.log、sanmao-agent-local-review-http-diagnostic.log（修正后的 HTTP 连接重置）
- sanmao-agent-local-review-qwen-adapter.log
- sanmao-agent-local-review-check-verified.log

结论：本地可评审；生产双图自检验收与全量门槛未通过。保留可回滚提交，暂停总目标，不开始下一阶段。
