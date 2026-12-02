import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTsRequire } from "./ts-require.mjs";

const AssistantMarkdown = createTsRequire(new URL("..", import.meta.url).pathname)("./components/AssistantMarkdown").default;
const nodeRequire = createRequire(import.meta.url);
const Icon = ({ name }) => createElement("i", { "data-icon": name });

test("assistant markdown renders headings, lists, links and block code", () => {
  const markup = renderToStaticMarkup(createElement(AssistantMarkdown, {
    content: "# Title\n\nA **bold** note with [link](https://example.com).\n\n- one\n- two\n\n```js\nconst answer = 42;\n```",
    Icon,
    onNotify: () => {},
  }));
  assert.match(markup, /<h1>Title<\/h1>/);
  assert.match(markup, /<strong>bold<\/strong>/);
  assert.match(markup, /href="https:\/\/example.com"/);
  assert.match(markup, /<ul>/);
  assert.match(markup, /assistant-code-block/);
});

test("assistant markdown inserts direction actions at the response boundary", () => {
  const markup = renderToStaticMarkup(createElement(AssistantMarkdown, {
    content: "### ??????\n\n1. ????",
    Icon,
    onNotify: () => {},
    directionPicker: { kind: "chat", directions: ["????"], disabled: false, onSelect: () => {} },
  }));
  assert.match(markup, /chat-direction-section/);
  assert.match(markup, /agent-direction-option/);
  assert.match(markup, /aria-label="[^"]+"/);
});

test("storyboard text uses structured tables, including headers without edge pipes", () => {
  const markup = renderToStaticMarkup(createElement(AssistantMarkdown, {
    content: "《九耳·石卵》精简分镜表\n\n画幅 2.39:1。\n\n时间 | 镜头 | 声音\n--- | :--- | ---:\n00:00 | **特写** | 风声\\|鸟鸣\n00:08 | 远景 | 雷声\n\n拍摄结束。",
    Icon,
    onNotify() {},
  }));
  assert.match(markup, /<h2>《九耳·石卵》精简分镜表<\/h2>/);
  assert.match(markup, /<table><thead><tr><th scope="col">时间<\/th>/);
  assert.match(markup, /<tbody><tr><td>00:00<\/td><td><strong>特写<\/strong><\/td><td>风声\|鸟鸣<\/td>/);
  assert.match(markup, /<p>拍摄结束。<\/p>/);
  assert.doesNotMatch(markup, /---/);
});

test("script labels stand out without losing the following line or paragraph", () => {
  const markup = renderToStaticMarkup(createElement(AssistantMarkdown, {
    content: "## 第一幕\n\n【镜头 1】山野远景。\n闪电划过。\n【音效】风声渐近。\n\n黎明时分，故事结束。",
    Icon,
    onNotify() {},
  }));
  assert.match(markup, /<strong>【镜头 1】<\/strong> 山野远景。/);
  assert.match(markup, /<p[^>]*>闪电划过。<\/p>/);
  assert.match(markup, /<strong>【音效】<\/strong> 风声渐近。/);
  assert.match(markup, /<p>黎明时分，故事结束。<\/p>/);
});

test("a long reply offers an independent full-text button without copying a partial code block", () => {
  const content = "## 附录说明\n\n" + ["```js", "const value = " + "1 + ".repeat(800) + "0;", "```", "全文末尾"].join("\n");
  const markup = renderToStaticMarkup(createElement(AssistantMarkdown, { content, Icon, onNotify() {} }));
  assert.match(markup, /<h2>附录说明<\/h2>/);
  assert.match(markup, /<button[^>]*aria-expanded="false"[^>]*>查看全文/);
  assert.ok(markup.indexOf("assistant-markdown-preview") < markup.indexOf(">查看全文"), "折叠预览应先于查看全文按钮");
  assert.doesNotMatch(markup, /aria-haspopup|<dialog|role="dialog"/);
  assert.doesNotMatch(markup, /const value|全文末尾|assistant-code-block/);
});

test("expanded long replies place the collapse action after the full text", () => {
  const actualReact = nodeRequire("react");
  const ExpandedAssistantMarkdown = createTsRequire(new URL("..", import.meta.url).pathname, {
    react: {
      ...actualReact,
      useId: () => "assistant-full-text-test",
      useRef: () => ({ current: null }),
      useState: () => [true, () => {}],
    },
  })("./components/AssistantMarkdown").default;
  const content = ["## 全文标题", ...Array.from({ length: 40 }, (_, index) => `第 ${index + 1} 段内容`)].join("\n\n");
  const markup = renderToStaticMarkup(createElement(ExpandedAssistantMarkdown, { content, Icon, onNotify() {} }));
  const fullTextIndex = markup.indexOf('aria-label="回复全文"');
  const collapseIndex = markup.indexOf(">收起全文</button>");
  assert.ok(fullTextIndex >= 0, "展开态应渲染回复全文区域");
  assert.ok(collapseIndex > fullTextIndex, "收起全文按钮应位于全文末尾");
  assert.match(markup, /<button[^>]*aria-expanded="true"[^>]*>收起全文/);
});
