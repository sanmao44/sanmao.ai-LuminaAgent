import assert from "node:assert/strict";
import test from "node:test";
import { createTsRequire } from "./ts-require.mjs";

function createCardHarness(overrides = {}) {
  const hooks = [];
  let cursor = 0;
  let dirty = false;
  let pendingEffects = [];
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = typeof initial === "function" ? initial() : initial;
      return [hooks[index], (value) => {
        const next = typeof value === "function" ? value(hooks[index]) : value;
        if (!Object.is(next, hooks[index])) dirty = true;
        hooks[index] = next;
      }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = { current: initial };
      return hooks[index];
    },
    useEffect(callback, dependencies) {
      const index = cursor++;
      const previous = hooks[index];
      if (!previous || dependencies.some((value, dependency) => !Object.is(value, previous[dependency]))) {
        hooks[index] = dependencies;
        pendingEffects.push(callback);
      }
    },
    useCallback: (callback) => callback,
    useMemo: (callback) => callback(),
  };
  const stub = { __esModule: true, default: () => null };
  const Card = createTsRequire(process.cwd(), {
    react,
    "@/components/AgentOrb": stub,
    "@/components/canvas/CanvasProcessingIndicator": stub,
    "@/components/ReferenceMentionEditor": stub,
    "@/components/canvas/CanvasInlineNameEditor": stub,
    "@/components/canvas/CanvasContextMenu": { canvasPromptOrbState: () => "idle" },
  })("./components/canvas/CanvasAgentNodeCard").default;
  const calls = [];
  const callback = (name) => (...args) => calls.push({ name, args });
  const props = {
    node: { id: "reply-1", type: "prompt", x: 0, y: 0, data: { text: "旧的输入内容", role: "Agent 回复" } },
    status: "completed",
    pending: false,
    role: "Agent 回复",
    agentInput: "最初的任务指令",
    agentResponse: "第一段：真正的回复\n第二段：保留换行与中文。",
    processingLabel: "",
    processingKind: "agent",
    editing: false,
    references: [],
    onPaste: callback("paste"),
    onPromptChange: callback("prompt"),
    onEdit: callback("edit"),
    onUseAsImagePrompt: callback("image"),
    onTextPreview: callback("preview"),
    ...overrides,
  };
  const render = () => {
    for (let pass = 0; pass < 20; pass += 1) {
      cursor = 0;
      dirty = false;
      pendingEffects = [];
      const tree = Card(props);
      for (const effect of pendingEffects) effect();
      if (!dirty) return tree;
    }
    throw new Error("Component did not settle after its effects");
  };
  return { render, props, calls };
}

function elements(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap((child) => elements(child, predicate));
  if (!tree || typeof tree !== "object") return [];
  return [
    ...(predicate(tree) ? [tree] : []),
    ...elements(tree.props?.children, predicate),
  ];
}

function textOf(tree) {
  if (Array.isArray(tree)) return tree.map(textOf).join("");
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  return tree && typeof tree === "object" ? textOf(tree.props?.children) : "";
}

function button(tree, label) {
  const result = elements(tree, (element) => element.type === "button" && textOf(element).includes(label));
  assert.equal(result.length, 1, `Expected one button containing ${label}`);
  return result[0];
}

function event(currentTarget = {}) {
  return {
    currentTarget,
    propagationStopped: false,
    defaultPrevented: false,
    stopPropagation() { this.propagationStopped = true; },
    preventDefault() { this.defaultPrevented = true; },
  };
}

test("completed Agent replies expose a text selection toggle and keep the real reply read-only", () => {
  const harness = createCardHarness();
  let tree = harness.render();
  const toggle = button(tree, "选择文字");
  assert.equal(toggle.props["aria-pressed"], false);
  assert.equal(elements(tree, (element) => element.type === "textarea").length, 0);

  const click = event();
  toggle.props.onClick(click);
  tree = harness.render();
  assert.equal(click.propagationStopped, true);
  assert.equal(button(tree, "退出选字").props["aria-pressed"], true);
  const [textarea] = elements(tree, (element) => element.type === "textarea");
  assert.ok(textarea);
  assert.equal(textarea.props["aria-label"], "选择 Agent 回复文字");
  assert.equal(textarea.props.readOnly, true);
  assert.equal(textarea.props.value, harness.props.agentResponse);
  assert.notEqual(textarea.props.value, harness.props.agentInput);
  assert.deepEqual(harness.calls, []);

  button(tree, "退出选字").props.onClick(event());
  assert.equal(elements(harness.render(), (element) => element.type === "textarea").length, 0);
  assert.deepEqual(harness.calls, []);
});

test("Agent reply selection preserves native mouse selection, word selection, and the copy context menu", () => {
  const harness = createCardHarness();
  button(harness.render(), "选择文字").props.onClick(event());
  const [textarea] = elements(harness.render(), (element) => element.type === "textarea");
  for (const name of ["onPointerDown", "onDoubleClick", "onContextMenu"]) {
    assert.equal(typeof textarea.props[name], "function", `${name} isolates the node gesture`);
    const interaction = event({ focus() {} });
    textarea.props[name](interaction);
    assert.equal(interaction.propagationStopped, true, `${name} cannot bubble into canvas gestures`);
    assert.equal(interaction.defaultPrevented, false, `${name} keeps its native text behavior`);
  }
  assert.deepEqual(harness.calls, []);
});

test("only completed, nonediting Agent replies expose the reply selection workflow", () => {
  for (const overrides of [
    { agentResponse: "", status: "idle", role: "Agent 输入" },
    { status: "running", pending: true },
    { editing: true },
  ]) {
    const tree = createCardHarness(overrides).render();
    assert.equal(elements(tree, (element) => element.type === "button" && textOf(element).includes("选择文字")).length, 0);
    assert.equal(elements(tree, (element) => element.type === "textarea").length, 0);
  }
});

test("copy selected reply text preserves whitespace, clears feedback after reselection, and resets on exit", async () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const copied = [];
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: { writeText: async (value) => copied.push(value) } },
  });
  try {
    const reply = "开头\n  选中的段落 \n结尾";
    const harness = createCardHarness({ agentResponse: reply });
    button(harness.render(), "选择文字").props.onClick(event());
    let tree = harness.render();
    assert.equal(button(tree, "复制选段").props.disabled, true);
    const [textarea] = elements(tree, (element) => element.type === "textarea");
    textarea.props.onSelect(event({ value: reply, selectionStart: 3, selectionEnd: reply.length - 2 }));
    tree = harness.render();
    const copy = button(tree, "复制选段");
    assert.equal(copy.props.disabled, false);
    const pointer = event();
    copy.props.onPointerDown(pointer);
    assert.equal(pointer.propagationStopped, true);
    assert.equal(pointer.defaultPrevented, true, "copy button preserves the native textarea selection and focus");
    const click = event();
    copy.props.onClick(click);
    await Promise.resolve();
    assert.deepEqual(copied, ["  选中的段落 \n"]);
    assert.equal(click.propagationStopped, true);
    assert.equal(textOf(harness.render()).includes("已复制选段"), true);
    assert.deepEqual(harness.calls, []);

    textarea.props.onSelect(event({ value: reply, selectionStart: 0, selectionEnd: 2 }));
    tree = harness.render();
    assert.equal(textOf(tree).includes("已复制选段"), false);
    button(tree, "退出选字").props.onClick(event());
    button(harness.render(), "选择文字").props.onClick(event());
    tree = harness.render();
    assert.equal(button(tree, "复制选段").props.disabled, true);
    assert.equal(textOf(tree).includes("已复制选段"), false);
  } finally {
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete globalThis.navigator;
  }
});

test("clipboard rejection keeps the selection available and explains the native keyboard fallback", async () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: { writeText: async () => { throw new Error("Permission denied"); } } },
  });
  try {
    const harness = createCardHarness();
    button(harness.render(), "选择文字").props.onClick(event());
    const [textarea] = elements(harness.render(), (element) => element.type === "textarea");
    textarea.props.onSelect(event({ value: harness.props.agentResponse, selectionStart: 0, selectionEnd: 3 }));
    button(harness.render(), "复制选段").props.onClick(event());
    await Promise.resolve();
    const tree = harness.render();
    assert.equal(textOf(tree).includes("复制失败，请按 Ctrl+C / ⌘C"), true);
    assert.equal(button(tree, "复制选段").props.disabled, false);
    assert.equal(elements(tree, (element) => element.type === "textarea")[0].props.value, harness.props.agentResponse);
    assert.deepEqual(harness.calls, []);
  } finally {
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete globalThis.navigator;
  }
});

test("a changed reply, rerun, editor transition, or node identity invalidates text selection", async () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const copied = [];
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: { writeText: async (value) => copied.push(value) } },
  });
  try {
    for (const change of ["reply", "rerun", "edit", "node"]) {
      const harness = createCardHarness();
      button(harness.render(), "选择文字").props.onClick(event());
      const [textarea] = elements(harness.render(), (element) => element.type === "textarea");
      textarea.props.onSelect(event({ value: harness.props.agentResponse, selectionStart: 0, selectionEnd: 3 }));
      button(harness.render(), "复制选段").props.onClick(event());
      await Promise.resolve();
      assert.equal(textOf(harness.render()).includes("已复制选段"), true);

      if (change === "reply") harness.props.agentResponse = "替换后的新回复";
      if (change === "node") harness.props.node = { ...harness.props.node, id: "different-reply" };
      if (change === "rerun") {
        harness.props.status = "running";
        harness.props.pending = true;
        harness.render();
        harness.props.status = "completed";
        harness.props.pending = false;
      }
      if (change === "edit") {
        harness.props.editing = true;
        harness.render();
        harness.props.editing = false;
      }
      let tree = harness.render();
      assert.equal(button(tree, "选择文字").props["aria-pressed"], false, `${change} exits text selection`);
      assert.equal(elements(tree, (element) => element.type === "textarea").length, 0);
      assert.equal(textOf(tree).includes("已复制选段"), false, `${change} clears the previous copy feedback`);
      button(tree, "选择文字").props.onClick(event());
      tree = harness.render();
      assert.equal(button(tree, "复制选段").props.disabled, true, `${change} cannot reuse the previous selection`);
      assert.equal(elements(tree, (element) => element.type === "textarea")[0].props.value, harness.props.agentResponse);
      assert.deepEqual(harness.calls, []);
    }
    assert.equal(copied.length, 4, "only the explicitly requested copies write the clipboard");
  } finally {
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete globalThis.navigator;
  }
});

test("a late clipboard response cannot mark a new reply or new selection as copied", async () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: {} },
  });
  try {
    for (const change of ["reply", "selection", "toggle"]) {
      let finishCopy;
      navigator.clipboard.writeText = () => new Promise((resolve) => { finishCopy = resolve; });
      const harness = createCardHarness();
      button(harness.render(), "选择文字").props.onClick(event());
      const [textarea] = elements(harness.render(), (element) => element.type === "textarea");
      textarea.props.onSelect(event({ value: harness.props.agentResponse, selectionStart: 0, selectionEnd: 3 }));
      button(harness.render(), "复制选段").props.onClick(event());
      assert.equal(typeof finishCopy, "function");
      if (change === "reply") harness.props.agentResponse = "下一条真正的新回复";
      if (change === "selection") textarea.props.onSelect(event({ value: harness.props.agentResponse, selectionStart: 3, selectionEnd: 8 }));
      if (change === "toggle") button(harness.render(), "退出选字").props.onClick(event());
      harness.render();
      finishCopy();
      await Promise.resolve();
      assert.equal(textOf(harness.render()).includes("已复制选段"), false, `${change} invalidates the old clipboard receipt`);
    }
  } finally {
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else delete globalThis.navigator;
  }
});
