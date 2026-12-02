import assert from "node:assert/strict";
import test from "node:test";
import { createTsRequire } from "./ts-require.mjs";

const menuActions = createTsRequire(process.cwd())("./lib/canvas/menu-actions");

test("appends the Agent action without changing existing quick action order", () => {
  const calls = [];
  const existing = {
    primaryActions: [
      { id: "first", icon: "one", label: "First", onClick: () => calls.push("first") },
    ],
    menuGroups: [{ id: "more", icon: "more", label: "More", actions: [] }],
    dangerAction: { id: "delete", icon: "delete", label: "Delete", onClick: () => calls.push("delete") },
  };

  const result = menuActions.appendCanvasAgentAction(existing, () => calls.push("agent"), "Agent title");

  assert.deepEqual(result.primaryActions.map((action) => action.id), ["first", "ask-agent"]);
  assert.equal(result.menuGroups, existing.menuGroups);
  assert.equal(result.dangerAction, existing.dangerAction);
  assert.equal(result.primaryActions[1].title, "Agent title");
  result.primaryActions[1].onClick();
  assert.deepEqual(calls, ["agent"]);
});

test("projects only unique group context actions with close wrappers", () => {
  const calls = [];
  const actions = {
    primaryActions: [
      { id: "arrange-group", icon: "arrange", label: "Arrange", onClick: () => calls.push("stale-arrange") },
      { id: "focus-group", icon: "focus", label: "Focus", onClick: () => calls.push("focus") },
    ],
    menuGroups: [
      { id: "group-actions", icon: "group-actions", label: "Group", actions: [
        { id: "download-group", icon: "download", label: "Download", onClick: () => calls.push("download") },
      ] },
      { id: "layer", icon: "layer", label: "Layer", actions: [
        { id: "raise", icon: "raise", label: "Raise", onClick: () => calls.push("raise") },
      ] },
    ],
    dangerAction: { id: "delete-group", icon: "delete", label: "Delete", onClick: () => calls.push("delete") },
  };
  const result = menuActions.projectCanvasGroupContextMenuGroups(actions, {
    onCopy: () => calls.push("copy"),
    closeAction: (action) => () => { calls.push("close"); action(); },
  });

  assert.deepEqual(result.map((group) => group.label), ["组操作", "层级", "删除"]);
  assert.deepEqual(result[0].actions.map((action) => action.id), ["copy-group"]);
  assert.deepEqual(result[1].actions.map((action) => action.id), ["raise"]);
  result[0].actions[0].onClick();
  result[1].actions[0].onClick();
  result[2].actions[0].onClick();
  assert.deepEqual(calls, ["close", "copy", "close", "raise", "close", "delete"]);
});

test("upscale results expose the same ready image actions as ordinary image nodes", () => {
  const calls = [];
  const handlers = {
    onReference: (node) => calls.push(["reference", node.id]),
    onDownload: (node) => calls.push(["download", node.id]),
    onAddAsset: (node) => calls.push(["asset", node.id]),
    onCinematic: (nodeId) => calls.push(["cinematic", nodeId]),
    onAngle: (nodeId) => calls.push(["angle", nodeId]),
    onMask: (nodeId) => calls.push(["mask", nodeId]),
    onImageOperations: (node) => calls.push(["image-operations", node.id]),
    onDelete: () => calls.push(["delete"]),
  };
  const media = {
    id: "media-image",
    type: "media",
    data: { kind: "image", url: "/media.png", status: "completed" },
  };
  const upscale = {
    id: "upscale-image",
    type: "upscale",
    data: { kind: "image", url: "/upscale.png", status: "completed" },
  };

  const mediaActions = menuActions.projectCanvasImageQuickActions(media, handlers);
  const upscaleActions = menuActions.projectCanvasImageQuickActions(upscale, handlers);

  assert.deepEqual(
    upscaleActions.primaryActions.map((action) => action.id),
    mediaActions.primaryActions.map((action) => action.id),
  );
  assert.deepEqual(
    upscaleActions.primaryActions.map((action) => action.disabled),
    mediaActions.primaryActions.map((action) => action.disabled),
  );
  upscaleActions.primaryActions.forEach((action) => action.onClick());
  upscaleActions.dangerAction.onClick();
  assert.deepEqual(calls, [
    ["cinematic", "upscale-image"],
    ["angle", "upscale-image"],
    ["mask", "upscale-image"],
    ["image-operations", "upscale-image"],
    ["reference", "upscale-image"],
    ["download", "upscale-image"],
    ["asset", "upscale-image"],
    ["delete"],
  ]);
});

test("unavailable upscale outputs disable image actions and clipboard copy", () => {
  const unavailable = [
    { id: "empty", type: "upscale", data: { kind: "image" } },
    { id: "blank", type: "upscale", data: { kind: "image", url: " " } },
    { id: "running", type: "upscale", data: { kind: "image", url: "/old.png", status: "running" } },
    { id: "failed", type: "upscale", data: { kind: "image", url: "/failed.png", status: "failed" } },
  ];
  const handlers = {
    onReference() {},
    onDownload() {},
    onAddAsset() {},
    onCinematic() {},
    onAngle() {},
    onMask() {},
    onImageOperations() {},
    onDelete() {},
  };

  for (const node of unavailable) {
    const actions = menuActions.projectCanvasImageQuickActions(node, handlers);
    assert.ok(actions.primaryActions.every((action) => action.disabled), `${node.id} should not expose active image actions`);
    const copyAction = menuActions.createCanvasCopyImageAction(node, () => assert.fail("unavailable output must not be copied"));
    assert.equal(copyAction.disabled, true);
    copyAction.onClick();
  }
});

test("ordinary images and upscale results both copy their ready output from the context menu", () => {
  const copied = [];
  const nodes = [
    { id: "media", type: "media", data: { kind: "image", url: "/media.png", status: "completed" } },
    { id: "upscale", type: "upscale", data: { kind: "image", url: "/upscale.png", status: "completed" } },
  ];

  for (const node of nodes) {
    const action = menuActions.createCanvasCopyImageAction(node, (url) => copied.push(url));
    assert.equal(action.id, "copy-image");
    assert.equal(action.disabled, false);
    action.onClick();
  }

  assert.deepEqual(copied, ["/media.png", "/upscale.png"]);
});
