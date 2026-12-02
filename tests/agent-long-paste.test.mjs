import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { createTsRequire } from "./ts-require.mjs";

const localRequire = createRequire(import.meta.url);
const React = localRequire("react");
const { renderToStaticMarkup } = localRequire("react-dom/server");
const loadTs = createTsRequire(process.cwd());
const longPaste = loadTs("./lib/agent/long-paste");
const Card = loadTs("./components/AgentLongTextPasteCard").default;

test("only long clipboard text is staged; short text remains a normal editor paste", () => {
  assert.equal(longPaste.isLongAgentPaste("a".repeat(longPaste.LONG_AGENT_PASTE_THRESHOLD - 1)), false);
  assert.equal(longPaste.isLongAgentPaste("a".repeat(longPaste.LONG_AGENT_PASTE_THRESHOLD)), true);
});

test("staged clipboard text normalizes line endings and preserves every character", () => {
  const original = "第一行\r\n第二行\r第三行";
  const normalized = longPaste.normalizeAgentPastedText(original);
  assert.equal(normalized, "第一行\n第二行\n第三行");
  assert.equal(longPaste.composeAgentDraft("已有输入", normalized), `已有输入\n\n${normalized}`);
});

test("multiple long pastes append in order and empty parts do not add separators", () => {
  assert.equal(longPaste.appendAgentLongPaste("第一段", "第二段"), "第一段\n\n第二段");
  assert.equal(longPaste.appendAgentLongPaste("", "第二段"), "第二段");
  assert.equal(longPaste.composeAgentDraft("输入", ""), "输入");
  assert.equal(longPaste.composeAgentDraft("", "长文"), "长文");
});

test("card renders a bounded preview with explicit reveal and remove controls", () => {
  const html = renderToStaticMarkup(React.createElement(Card, {
    text: "导演脚本 ".repeat(20),
    onReveal() {},
    onRemove() {},
  }));
  assert.match(html, /待发送长文本/);
  assert.match(html, /在文本框中显示/);
  assert.match(html, /移除长文本/);
  assert.match(html, /…/);
});

test("card preview compacts whitespace without changing the staged source", () => {
  assert.equal(longPaste.previewAgentLongPaste("  这是\n一段   文本  "), "这是 一段 文本");
  assert.equal(longPaste.previewAgentLongPaste("x".repeat(80), 5), "xxxxx…");
  assert.equal("x".repeat(80).length, 80);
});

test("a sent long message stays compact with an inline full-text trigger", () => {
  const Message = loadTs("./components/AgentLongTextMessage").default;
  const content = "场景开头\n" + "很长的脚本台词。\n".repeat(200) + "原文结尾只在全文里";
  assert.equal(longPaste.isLongAgentMessage(content), true);
  assert.equal(longPaste.isLongAgentMessage("短消息"), false);
  assert.equal(longPaste.isLongAgentMessage(Array(19).fill("行").join("\r\n")), true);
  const html = renderToStaticMarkup(React.createElement(Message, { text: content }));
  assert.match(html, /<button[^>]*aria-expanded="false"[^>]*>/);
  assert.doesNotMatch(html, /aria-haspopup|role="dialog"/);
  assert.match(html, /场景开头/);
  assert.doesNotMatch(html, /<dialog|agent-long-text-dialog|原文结尾只在全文里|待发送长文本/);
  assert.ok(html.length < 600);
});
