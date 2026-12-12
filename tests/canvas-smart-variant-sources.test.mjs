import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const sourceUrl = new URL("../lib/canvas/smart-variant.ts", import.meta.url);
const source = (await readFile(sourceUrl, "utf8")).replace(
  'import type { SmartVariantSourceUnit } from "@/lib/canvas/model";\n',
  '',
);
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  fileName: sourceUrl.pathname,
}).outputText;
const smartVariant = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`,
);

test("projects only directly connected prompt sources and keeps their order", () => {
  const document = {
    nodes: [
      { id: "prompt-1", type: "prompt", data: { name: "Agent 1", agentResponse: "  first response  " } },
      { id: "prompt-2", type: "prompt", data: { name: "Agent 2", text: "second response" } },
      { id: "prompt-3", type: "prompt", data: { name: "Ignored", text: "not connected" } },
      { id: "generator", type: "generator", data: { prompt: "shared prompt" } },
    ],
    edges: [
      { id: "edge-1", source: "prompt-1", target: "generator", kind: "context" },
      { id: "edge-2", source: "prompt-2", target: "generator", kind: "reference" },
      { id: "edge-3", source: "prompt-3", target: "generator", kind: "generated" },
    ],
  };

  assert.deepEqual(
    smartVariant.canvasSmartVariantSources(document, document.nodes[3]),
    [
      { id: "shared-prompt", name: "共同提示词", text: "shared prompt" },
      { id: "prompt-1", name: "Agent 1", text: "first response" },
      { id: "prompt-2", name: "Agent 2", text: "second response" },
    ],
  );
});

test("returns no sources without a generator or a usable direct prompt", () => {
  const document = {
    nodes: [
      { id: "image", type: "media", data: { kind: "image" } },
      { id: "generator", type: "generator", data: { prompt: "" } },
      { id: "prompt", type: "prompt", data: { text: "" } },
    ],
    edges: [{ id: "edge", source: "prompt", target: "generator", kind: "context" }],
  };
  assert.deepEqual(smartVariant.canvasSmartVariantSources(document, document.nodes[0]), []);
  assert.deepEqual(smartVariant.canvasSmartVariantSources(document, document.nodes[1]), []);
});

test("orders plans by authored source units and de-duplicates repeated categories", () => {
  const sourceUnits = [
    {
      id: "role-1:section-1",
      sourceId: "role-1",
      sourceName: "七角色",
      text: "### 1. 玄鸟 · 夜行信使\n**Prompt**：Full-body portrait of Xuan Niao, black feather cloak under blue moonlight.",
    },
    {
      id: "role-1:section-2",
      sourceId: "role-1",
      sourceName: "七角色",
      text: "### 2. 白泽 · 云端学者\n**Prompt**：Full-body portrait of Bai Ze, white hair and jade scroll on a cloud terrace.",
    },
  ];
  const message = JSON.stringify({
    categories: ["提示词", "提示词"],
    variants: [
      { sourceId: "role-1:section-2", category: "提示词", instruction: "Full-body portrait of Bai Ze, white hair and jade scroll on a cloud terrace." },
      { sourceId: "role-1:section-1", category: "提示词", instruction: "Full-body portrait of Xuan Niao, black feather cloak under blue moonlight." },
    ],
  });

  const plan = smartVariant.parseSmartVariantPlan(message, sourceUnits);
  assert.deepEqual(plan.categories, ["提示词"]);
  assert.deepEqual(plan.variants.map((variant) => variant.sources), sourceUnits.map((unit) => [unit.text]));
  assert.match(plan.variants[0].instruction, /Xuan Niao/);
  assert.match(plan.variants[1].instruction, /Bai Ze/);
});

test("rejects a plan whose instruction belongs to another source unit", () => {
  const sourceUnits = [
    {
      id: "role-a",
      sourceId: "role-a",
      sourceName: "角色 A",
      text: "### 玄鸟\n**Prompt**：Full-body portrait of Xuan Niao under blue moonlight.",
    },
    {
      id: "role-b",
      sourceId: "role-b",
      sourceName: "角色 B",
      text: "### 白泽\n**Prompt**：Full-body portrait of Bai Ze on a cloud terrace.",
    },
  ];
  const message = JSON.stringify({
    categories: ["提示词"],
    variants: [
      { sourceId: "role-a", instruction: "Full-body portrait of Bai Ze on a cloud terrace." },
      { sourceId: "role-b", instruction: "Full-body portrait of Xuan Niao under blue moonlight." },
    ],
  });

  assert.throws(() => smartVariant.parseSmartVariantPlan(message, sourceUnits), /身份或主体锚点不匹配/);
});

test("accepts an English prompt when the authored source uses a Chinese heading", () => {
  const sourceUnits = [{
    id: "role-en",
    sourceId: "role-en",
    sourceName: "角色文案",
    text: "### 玄鸟 · 夜行信使\n**设定**：黑羽短斗篷。\n**Prompt**：Full-body portrait of Xuan Niao, black feather cloak under blue moonlight.",
  }];
  const message = JSON.stringify({
    categories: ["提示词"],
    variants: [{
      sourceId: "role-en",
      instruction: "Full-body portrait of Xuan Niao, black feather cloak under blue moonlight.",
    }],
  });

  assert.doesNotThrow(() => smartVariant.parseSmartVariantPlan(message, sourceUnits));
});

test("planning prompt keeps each authored body as an independent image", () => {
  const prompt = smartVariant.smartVariantPlanningPrompt([{
    id: "role-1",
    sourceId: "role-1",
    sourceName: "七角色",
    text: "### 1. 玄鸟\n**Prompt**：Full-body portrait of Xuan Niao.",
  }]);

  assert.match(prompt, /每条原文段落都要独立出图/);
  assert.match(prompt, /导语、标题和说明只作为该段上下文/);
  assert.match(prompt, /最终提示词只使用对应段落的 instruction/);
});
