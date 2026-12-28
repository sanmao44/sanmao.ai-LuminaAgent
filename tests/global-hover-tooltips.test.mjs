import assert from "node:assert/strict";
import test from "node:test";
import { createTsRequire } from "./ts-require.mjs";

function mountTooltips(t) {
  const pending = [];
  const styleReads = [];
  let deliver, attributeFilter, cleanup;
  class MutationObserver {
    constructor(callback) { deliver = callback; }
    observe(_, options) { attributeFilter = options.attributeFilter; }
    disconnect() {}
  }
  class Element {
    innerText = "";
    textContent = "";
    children = [];
    constructor(tagName, attrs = {}, parent = null) {
      this.tagName = tagName;
      this.attrs = new Map(Object.entries(attrs));
      this.parentElement = parent;
      parent?.children.push(this);
    }
    matches(selector) {
      return this.tagName === "BUTTON" && this.hasAttribute("aria-label") && selector.includes("button[aria-label]");
    }
    closest(selector) {
      if ([...this.attrs.keys()].some((name) => selector.includes("[" + name + "]"))) return this;
      return this.parentElement?.closest(selector) ?? null;
    }
    querySelectorAll() { return this.children.flatMap((child) => [child, ...child.querySelectorAll()]); }
    getAttribute(name) { return this.attrs.get(name) ?? null; }
    hasAttribute(name) { return this.attrs.has(name); }
    setAttribute(name, value) { this.attrs.set(name, value); this.changed(name); }
    removeAttribute(name) { if (this.attrs.delete(name)) this.changed(name); }
    changed(attributeName) {
      if (attributeFilter?.includes(attributeName)) pending.push({ type: "attributes", target: this, attributeName });
    }
  }

  const body = new Element("BODY");
  const events = { addEventListener() {}, removeEventListener() {} };
  const dom = {
    Element, HTMLElement: Element, MutationObserver,
    document: { ...events, body },
    window: { ...events, getComputedStyle(element) {
      styleReads.push(element);
      return { getPropertyValue: () => "" };
    } },
  };
  t.after(() => cleanup?.());
  for (const [key, value] of Object.entries(dom)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
    globalThis[key] = value;
  }
  const load = createTsRequire(process.cwd(), {
    react: {
      useRef: () => ({ current: null }),
      useState: () => [null, () => {}],
      useLayoutEffect() {},
      useEffect(effect) { cleanup = effect(); },
    },
  });
  load("./components/GlobalHoverTooltips").default();
  function flush(record) {
    pending.push(record);
    // Observer writes arrive in the next batch. Bound delivery even on regression.
    for (let batch = 0; pending.length && batch < 6; batch++) deliver(pending.splice(0));
    assert.equal(pending.length, 0, "tooltip mutations must converge");
  }
  return { Element, body, flush, styleReads };
}

test("canvas layout icon tooltips settle without repeatedly adding and removing title", (t) => {
  const { Element, body, flush } = mountTooltips(t);
  // CanvasSelectionToolbar mounts these wrapped icons when two or more nodes are selected.
  const wrapper = new Element("SPAN", { "data-tooltip": "左对齐" }, body);
  const wrapped = new Element("BUTTON", { "aria-label": "左对齐", title: "左对齐" }, wrapper);
  const plain = new Element("BUTTON", { "aria-label": "复制" }, body);
  flush({ type: "childList", target: body, addedNodes: [wrapper, plain], removedNodes: [] });
  assert.equal(wrapper.getAttribute("data-tooltip"), "左对齐");
  assert.equal(wrapped.getAttribute("title"), null);
  assert.equal(plain.getAttribute("title"), "复制");
});

test("changing marquee dimensions inside a disabled subtree does not measure the canvas", (t) => {
  const { Element, body, flush, styleReads } = mountTooltips(t);
  const stage = new Element("DIV", {}, body);
  const marquee = new Element("DIV", { "data-global-tooltip-disabled": "" }, stage);
  const label = new Element("B", {}, marquee);
  styleReads.length = 0;
  flush({ type: "childList", target: label, addedNodes: [{ textContent: "1200 × 800 px" }], removedNodes: [] });
  assert.equal(styleReads.length, 0);
});
