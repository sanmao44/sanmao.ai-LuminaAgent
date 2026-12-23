---
name: SANMAO.AI 平台指南
description: 离线查询 SANMAO.AI 的本机启动、模型配置、Agent、超级画布、技能和 MCP、命令步骤与文件交付。
version: 1.0.0
tags:
  - sanmao-docs
  - /sanmao-docs
  - 平台指南
  - 使用帮助
allowed-tools: sanmao_docs_lookup
---

# SANMAO.AI 平台指南

- 在主 Agent 或超级画布的 Agent 中选择本技能，或发送 `/sanmao-docs` 查看目录。命令后可以直接跟问题，例如 `/sanmao-docs 终端执行`。
- 遇到明确的 SANMAO.AI 用法问题时，平台会调用本地只读工具 `sanmao_docs_lookup`，查找 `references/` 中随应用分发的指南，并附上本轮使用的条目。
- 在技能工具中，可用 `skill_read` 读取本技能的 `references/` 条目。
- 指南描述当前安装随附的产品用法。模型可用性、任务状态和文件是否已生成，请在对应界面核对。
- 查询支持关闭联网的会话，也可在未配置对话模型时使用。查询工具只读取随应用分发的指南。
