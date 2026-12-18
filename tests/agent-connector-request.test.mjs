import assert from "node:assert/strict";
import test from "node:test";
import { createTsRequire } from "./ts-require.mjs";

const { connectorDirective, resolveConnectorSelection } = createTsRequire(process.cwd())("./packages/agent-core/connector-request");

test("explicit MCP service and tool wording resolves the service, not the tool phrase", () => {
  const instruction = "使用 MCP observation 服务的 capture 工具获取观测图片，然后描述图中内容。";
  const directive = connectorDirective(instruction);
  assert.equal(directive?.name, "observation");
  assert.equal(directive?.instruction, instruction);
  assert.equal(directive?.explicit, true);
  assert.equal(directive?.generatesMedia, false);

  const selection = resolveConnectorSelection(instruction, undefined, () => [
    { id: "observation", name: "Observation", enabled: true },
  ]);
  assert.equal(selection?.state, "ready");
  assert.equal(selection?.serverId, "observation");
});

test("the MCP protocol prefix does not hide an installed catalog connector", () => {
  const instruction = "请用 GitHub MCP 读取当前仓库的最新 issue。";
  const selection = resolveConnectorSelection(instruction, undefined, () => [
    { id: "recovery-mcp", name: "Recovery MCP", catalogId: "github", enabled: true },
  ]);
  assert.equal(selection?.state, "ready");
  assert.equal(selection?.serverId, "recovery-mcp");
});