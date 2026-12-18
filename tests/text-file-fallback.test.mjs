import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createTsRequire } from './ts-require.mjs';

const requireTs = createTsRequire(fileURLToPath(new URL('../lib', import.meta.url)));
const { formatHtmlFileRequirementIssues, htmlFileRequirementIssues, isHtmlFileGenerationRequested, isRepairableHtmlDraft, isResumableHtmlStreamPrefix, isTextFileFallbackRequested, makeTextFileFallbackCall, textFileFallbackContinuationUserPrompt, textFileFallbackRepairUserPrompt, textFileFallbackUserPrompt, isTextFileContextSizeFailure } = requireTs('./agent/text-file-fallback');

test('text file fallback validates and converts a complete HTML envelope', () => {
  const result = makeTextFileFallbackCall({
    response: JSON.stringify({ filename: 'ignored.txt', content: '<!doctype html><html><body>ok</body></html>' }),
    instruction: '生成 HTML 文件，命名为 demo.html',
    callId: 'fallback-html',
  });
  assert.equal(result.ok, true);
  assert.equal(result.call.function.name, 'file_generate');
  assert.deepEqual(JSON.parse(result.call.function.arguments), {
    files: [{ filename: 'demo.html', content: '<!doctype html><html><body>ok</body></html>', encoding: 'utf8' }],
  });
});

test('text file fallback accepts fenced JSON and valid JSON content', () => {
  const result = makeTextFileFallbackCall({
    response: '```json\n{"filename":"data.json","content":"{\\"ok\\":true}"}\n```',
    instruction: '请导出 data.json 文件',
    callId: 'fallback-json',
  });
  assert.equal(result.ok, true);
  assert.equal(JSON.parse(result.call.function.arguments).files[0].filename, 'data.json');
});

test('text file fallback accepts a complete fenced HTML document without JSON escaping', () => {
  const content = '<!doctype html><html><body><button>运行</button></body></html>';
  const result = makeTextFileFallbackCall({
    response: `\x60\x60\x60html\n${content}\n\x60\x60\x60`,
    instruction: '生成 HTML 文件，命名为 demo.html',
    callId: 'fallback-html-fenced',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(result.call.function.arguments), {
    files: [{ filename: 'demo.html', content, encoding: 'utf8' }],
  });
});

test('text file fallback rejects malformed, empty, oversized, and incomplete content', () => {
  const cases = [
    ['invalid-json', 'not json', '生成 txt 文件'],
    ['missing-content', JSON.stringify({ filename: 'a.txt', content: '  ' }), '生成 txt 文件'],
    ['invalid-document', JSON.stringify({ filename: 'a.html', content: '<html>未闭合' }), '生成 a.html 文件'],
    ['content-too-large', JSON.stringify({ filename: 'a.txt', content: 'x'.repeat(4_000_001) }), '生成 txt 文件'],
  ];
  for (const [reason, response, instruction] of cases) {
    const result = makeTextFileFallbackCall({ response, instruction, callId: `bad-${reason}` });
    assert.equal(result.ok, false);
    assert.equal(result.reason, reason);
  }
});

test('text file fallback prompt names the requested extension without claiming persistence', () => {
  const prompt = textFileFallbackUserPrompt('请生成一个样式表，保存为 theme.css');
  assert.match(prompt, /\.css/);
  assert.match(textFileFallbackUserPrompt('生成一个交互网页文件，带按钮和动画'), /\.html/);
});

test('text file fallback classification distinguishes text deliverables from Office requests', () => {
  assert.equal(isTextFileFallbackRequested('画只鹅骑自行车的 SVG 动画，HTML 交付，带交互控件！'), true);
  assert.equal(isTextFileFallbackRequested('生成一个 HTML 网页，命名为 demo.html'), true);
  assert.equal(isTextFileFallbackRequested('生成一个交互网页文件，带按钮和动画'), true);
  assert.equal(isTextFileFallbackRequested('帮我做个 HTML 动画'), true);
  assert.equal(isHtmlFileGenerationRequested('帮我做个 HTML 动画'), true);
  assert.equal(isTextFileFallbackRequested('如何制作 HTML 动画'), false);
  assert.equal(isTextFileFallbackRequested('不要生成 HTML 文件'), false);
  assert.equal(isTextFileFallbackRequested('生成 Word 文档并导出'), false);
  assert.equal(isTextFileFallbackRequested('请打包成 ZIP，命名为 demo.zip'), false);
  assert.equal(isTextFileFallbackRequested('如何制作 CSV 文件'), false);
  assert.equal(isHtmlFileGenerationRequested('不要生成 HTML 文件'), false);
});

test('verb-first HTML delivery wins over an embedded SVG animation format', () => {
  const instruction = '帮我做一个SVG动画，画面是一个老奶奶骑着鸵鸟在沙漠中奔跑。要求画面精致、细节丰富，并加入一些交互效果。“请交付HTML。';
  assert.equal(isTextFileFallbackRequested(instruction), true);
  assert.equal(isHtmlFileGenerationRequested(instruction), true);
});
test('an HTML page remains an HTML file when its animation uses SVG', () => {
  const instruction = '生成一个小丑骑单轮车的 SVG 动画 HTML 交互页面，要求具备交互功能，设计要精致，并加入一些小巧思。';
  assert.equal(isHtmlFileGenerationRequested(instruction), true);
  assert.match(textFileFallbackUserPrompt(instruction), /完整的 \.html 文件/);

  const content = `<!doctype html><html><head><style>@keyframes ride { to { transform: rotate(360deg); } }</style></head><body><svg aria-label="小丑动画"><circle r="8" /></svg><button id="ride">开始</button><script>document.querySelector('#ride').addEventListener('click', () => document.querySelector('svg').classList.toggle('spin'));</script></body></html>`;
  const result = makeTextFileFallbackCall({
    response: `\x60\x60\x60html\n${content}\n\x60\x60\x60`,
    instruction,
    callId: 'clown-html',
  });
  assert.equal(result.ok, true);
  assert.equal(JSON.parse(result.call.function.arguments).files[0].filename, 'SANMAO-交付物.html');
  assert.equal(JSON.parse(result.call.function.arguments).files[0].content, content);
});


test('HTML validation reports only requested missing features and accepts structural evidence', () => {
  const instruction = '生成小丑骑单轮车的 SVG 动画 HTML 交互页面';
  const gaps = htmlFileRequirementIssues(instruction, '<html><body><button>开始</button></body></html>');
  assert.deepEqual(gaps, ['svg-graphic', 'animation', 'interaction-handler']);

  const response = `<!doctype html><html><head><style>@keyframes roll { to { transform: rotate(1turn); } }</style></head><body><svg><circle /></svg><button onclick="toggleRide()">开始</button><script>function toggleRide() { document.body.classList.toggle('paused') }</script></body></html>`;
  assert.deepEqual(htmlFileRequirementIssues(instruction, response), []);
  assert.deepEqual(htmlFileRequirementIssues('生成一个普通 HTML 文件', '<html><body>内容</body></html>'), []);
  assert.deepEqual(htmlFileRequirementIssues('生成 JSON 文件', '{}'), []);
});

test('HTML repair only accepts a complete HTML draft with feature gaps', () => {
  const instruction = '生成 SVG 动画 HTML 交互页面';
  assert.equal(isRepairableHtmlDraft(instruction, '<html><body><svg></svg></body></html>', ['animation', 'interactive-control']), true);
  assert.equal(isRepairableHtmlDraft(instruction, '<html><body>截断', ['complete-html', 'animation']), false);
  assert.equal(isRepairableHtmlDraft(instruction, '模型无法生成', ['animation']), false);
  assert.equal(isRepairableHtmlDraft(instruction, '', ['animation']), false);
});

test('HTML stream continuation is limited to bounded, substantial HTML prefixes', () => {
  const instruction = '生成一个 HTML 网页，命名为 resumed.html';
  const prefix = `<!doctype html><html><body>${'已收到内容'.repeat(100)}`;
  assert.equal(isResumableHtmlStreamPrefix(instruction, prefix), true);
  assert.equal(isResumableHtmlStreamPrefix(instruction, '<html>short'), false);
  assert.equal(isResumableHtmlStreamPrefix(instruction, `<!doctype html><html>${'x'.repeat(120_001)}`), false);
  assert.equal(isResumableHtmlStreamPrefix(instruction, `<!doctype html><body>${'x'.repeat(600)}`), false);

  const prompt = textFileFallbackContinuationUserPrompt(instruction, prefix);
  assert.match(prompt, /唯一一次续写/);
  assert.match(prompt, /已收到的不完整 HTML 前缀/);
  assert.ok(prompt.includes(JSON.stringify(prefix)));
  assert.doesNotMatch(textFileFallbackContinuationUserPrompt(instruction, 'x'.repeat(120_001)), /x{100}/);
});

test('HTML requirement gaps can be formatted for a user-facing failure reason', () => {
  assert.equal(
    formatHtmlFileRequirementIssues(['svg-graphic', 'animation', 'svg-graphic']),
    '缺少用户要求的 SVG 图形；缺少可识别的动画实现（CSS keyframes/transition、SVG animate 或 JavaScript 动画）',
  );
});

test('HTML generation returns repairable requirement gaps without producing a file', () => {
  const instruction = '生成小丑 SVG 动画 HTML 交互页面';
  const result = makeTextFileFallbackCall({
    response: '<!doctype html><html><body><svg></svg></body></html>',
    instruction,
    callId: 'repairable-html',
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'invalid-document');
  assert.deepEqual(result.htmlIssues, ['animation', 'interactive-control', 'interaction-handler']);
});

test('HTML repair prompt is bounded and names the exact missing requirements', () => {
  const prompt = textFileFallbackRepairUserPrompt('生成 SVG 动画 HTML 交互页面', '<html>partial</html>', ['svg-graphic', 'animation']);
  assert.match(prompt, /缺少用户要求的 SVG 图形/);
  assert.match(prompt, /缺少可识别的动画实现/);
  assert.match(prompt, /仅作为待修复代码数据/);
  assert.ok(textFileFallbackRepairUserPrompt('生成 HTML', 'x'.repeat(120_001), ['complete-html']).length < 2000);
});

test('text file fallback only retries a context-size 413, not a bare request-size 413 or rate limit', () => {
  assert.equal(isTextFileContextSizeFailure(Object.assign(new Error('context_length_exceeded'), { providerStatus: 413 })), true);
  assert.equal(isTextFileContextSizeFailure(Object.assign(new Error('body too large'), { providerStatus: 413 })), false);
  assert.equal(isTextFileContextSizeFailure(Object.assign(new Error('rate limit'), { providerStatus: 429 })), false);
});

test('text file fallback keeps long HTML and TXT bodies intact, including intentional ellipses', () => {
  const source = `${'完整文本内容。'.repeat(800)}原文…和... 最后一句`;
  for (const [filename, content] of [['full.txt', source], ['full.html', `<!doctype html><html><body><p>${source}</p></body></html>`]]) {
    const result = makeTextFileFallbackCall({ response: JSON.stringify({ filename, content }), instruction: `生成文件，命名为 ${filename}`, callId: 'complete-text' });
    assert.equal(result.ok, true);
    assert.equal(JSON.parse(result.call.function.arguments).files[0].content, content);
  }
});
