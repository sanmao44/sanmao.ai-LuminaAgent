import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { Children, createElement, isValidElement } from "react";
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

function elements(node, predicate) {
  if (!isValidElement(node)) return [];
  return [...(predicate(node) ? [node] : []), ...Children.toArray(node.props.children).flatMap((child) => elements(child, predicate))];
}

test("each visible table copies and downloads only its own data, including rows beyond the collapsed reply", async (t) => {
  const downloads = [];
  const copies = [];
  t.mock.getter(globalThis, "navigator", () => ({ clipboard: { writeText: async (text) => copies.push(text) } }));
  const project = new URL("..", import.meta.url).pathname;
  const load = createTsRequire(project, {
    react: { ...nodeRequire("react"), useState: () => [false, () => {}], useRef: () => ({ current: null }), useId: () => "table-id", useEffect: () => {} },
    "@/lib/agent/chat-file-download": { downloadChatFile: async (file) => downloads.push(file) },
  });
  const renderTable = load("./components/AssistantMarkdownTable").default;
  const buttons = [];
  const Markdown = createTsRequire(project, {
    "./AssistantMarkdownTable": (props) => {
      const table = renderTable(props);
      buttons.push(elements(table, (node) => node.type === "button").map((node) => node.props));
      return table;
    },
  })("./components/AssistantMarkdown").default;
  const rows = ['01 | **特写**, "风声"', ...Array.from({ length: 20 }, (_, i) => `${i + 2} | 镜头 ${i + 2}`), '22 | `=仅作文字`'];
  const content = ["表头 | 说明", "--- | ---", "前组 | 另一个表", "", "镜号 | 声音", "--- | ---", ...rows, "", "表格之后的文字", "", "长段落".repeat(810)].join("\n");
  const markup = renderToStaticMarkup(createElement(Markdown, { content, Icon, onNotify() {} }));
  assert.doesNotMatch(markup, /仅作文字/);
  assert.equal(buttons.length, 2);
  for (const tableButtons of buttons) {
    assert.deepEqual(tableButtons.map((button) => button["aria-label"]), ["复制表格", "下载表格", "放大查看表格"]);
    await tableButtons[0].onClick();
    await tableButtons[1].onClick();
  }
  assert.equal(copies[0], "表头\t说明\r\n前组\t另一个表");
  assert.equal(downloads[0].content, "\uFEFF表头,说明\r\n前组,另一个表");
  assert.match(copies[1], /^镜号\t声音\r\n01\t"特写, ""风声"""/u);
  assert.match(copies[1], /\r\n22\t'=仅作文字$/u);
  assert.match(downloads[1].content, /^\uFEFF镜号,声音\r\n01,"特写, ""风声"""/u);
  assert.match(downloads[1].content, /\r\n22,'=仅作文字$/u);
  assert.doesNotMatch(copies[1], /另一个表|表格之后的文字/);
  assert.equal(downloads[1].mimeType, "text/csv;charset=utf-8");
  assert.match(downloads[1].name, /\.csv$/u);
});

test("the table dialog opens with all rows, closes, and returns focus to its own trigger", async () => {
  let open = false;
  let effect;
  let focusCount = 0;
  const tableDialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  const downloads = [];
  const Table = createTsRequire(new URL("..", import.meta.url).pathname, {
    react: {
      ...nodeRequire("react"),
      useState: () => [open, (value) => { open = value; }],
      useRef: () => ({ current: null }),
      useId: () => "full-table-id",
      useEffect: (callback) => { effect = callback; },
    },
    "@/lib/agent/chat-file-download": { downloadChatFile: async (file) => downloads.push(file) },
  })("./components/AssistantMarkdownTable").default;
  const props = { columns: ["A", "B"], rows: [["visible", "first"], ["last", "第一行\n第二行"]], visibleRows: 1, renderCell: (value) => [value], Icon, onNotify() {} };
  const find = (node, name) => elements(node, (element) => element.props["aria-label"] === name)[0].props;
  const inline = Table(props);
  const trigger = find(inline, "放大查看表格");
  assert.doesNotMatch(renderToStaticMarkup(inline), /第二行/u);
  trigger.onClick();
  const expanded = Table(props);
  const panel = elements(expanded, (node) => node.type === "dialog")[0];
  panel.props.ref.current = tableDialog;
  find(expanded, "放大查看表格").ref.current = { focus: () => { focusCount += 1; } };
  effect();
  assert.equal(tableDialog.open, true);
  assert.match(renderToStaticMarkup(panel), /第一行\n第二行/u);
  find(panel, "关闭预览").onClick();
  assert.equal(tableDialog.open, false);
  panel.props.onClose();
  assert.equal(focusCount, 1);
  assert.equal(elements(Table(props), (node) => node.type === "dialog").length, 0);
  await find(inline, "下载表格").onClick();
  assert.equal(downloads[0].content, '\uFEFFA,B\r\nvisible,first\r\nlast,"第一行\n第二行"');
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

test("a long search digest separates each summary from its complete original excerpt", () => {
  const content = Array.from({ length: 3 }, (_, i) => [
    `${i + 1}. 样例来源 ${i + 1}`, "", `**摘要：** 重点 ${i + 1}`, "正文片段：",
    `${"页面资料。".repeat(180)} 摘录结尾 ${i + 1}`,
  ].join("\n")).join("\n\n");
  const props = { content, Icon, onNotify() {} };
  const preview = renderToStaticMarkup(createElement(AssistantMarkdown, props));
  assert.match(preview, /<h3>样例来源 1<\/h3><p>重点 1<\/p><details><summary>原始资料<\/summary>/u);
  assert.match(preview, /查看全部来源 · 3 条/u);
  assert.doesNotMatch(preview, /样例来源 3/u);
  const normal = renderToStaticMarkup(createElement(AssistantMarkdown, { ...props, content: `# 长篇方案\n\n${content}` }));
  assert.match(normal, /<h1>长篇方案<\/h1>/u);
  assert.doesNotMatch(normal, /<details>|查看全部来源/u);
});
