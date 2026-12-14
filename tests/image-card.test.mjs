import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTsRequire } from "./ts-require.mjs";

const ImageCard = createTsRequire(process.cwd())("./components/ImageCard").default;
const Icon = ({ name }) => createElement("i", { "data-icon": name });

const item = {
  id: "image-1",
  url: "https://example.com/image.png",
  prompt: "A quiet studio",
  source: "generate",
  createdAt: 1_735_000_000_000,
  favorite: false,
  modelName: "image-model",
  references: [{ id: "ref-1", name: "brief.txt", url: "", kind: "text", text: "warm light" }],
};

test("image card renders history metadata, references, and page-owned actions", () => {
  const markup = renderToStaticMarkup(createElement(ImageCard, {
    item,
    Icon,
    sourceLabel: (source) => source === "generate" ? "直接生成" : source,
    onEdit: () => {},
    onReuse: () => {},
    onReference: () => {},
    onDownload: () => {},
    onFavorite: () => {},
    onDelete: () => {},
    onOpenAngle: () => {},
    onOpenOutpaint: () => {},
  }));
  assert.match(markup, /image-card/);
  assert.match(markup, /A quiet studio/);
  assert.match(markup, /reference-text-thumb/);
  assert.match(markup, /直接生成/);
  assert.match(markup, /修改/);
  assert.match(markup, /参考图/);
});

test("image card exposes the share download beside the regular download when an image reference exists", () => {
  const markup = renderToStaticMarkup(createElement(ImageCard, {
    item: {
      ...item,
      references: [{ id: "ref-1", name: "reference.png", url: "/api/storage/file?name=reference.png", kind: "image" }],
    },
    Icon,
    sourceLabel: () => "直接生成",
    onDownload: () => {},
    onDownloadShare: () => {},
  }));
  assert.match(markup, /class="download-share-action"/);
  assert.match(markup, />下载分享版</);
  assert.doesNotMatch(markup, /download-share-action[^>]*disabled/);
});

test("image card keeps share download available when the image has no references", () => {
  const markup = renderToStaticMarkup(createElement(ImageCard, {
    item,
    Icon,
    sourceLabel: () => "直接生成",
    onDownloadShare: () => {},
  }));
  assert.match(markup, /class="download-share-action"/);
  assert.doesNotMatch(markup, /class="download-share-action"[^>]*disabled/);
});

test("image card keeps selection presentation separate from preview", () => {
  const markup = renderToStaticMarkup(createElement(ImageCard, {
    item,
    Icon,
    selected: true,
    selectionMode: true,
    sourceLabel: () => "直接生成",
    onSelect: () => {},
    onPreview: () => {},
  }));
  assert.match(markup, /select-mark checked/);
  assert.match(markup, /data-icon="check"/);
});
