import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { inspectAgentHtml } = load('./apps/api/agent-html-verification');
const { browserExecutable } = load('./lib/agent/browser-executable');
const { createHtmlReviewer } = load('./lib/agent/html-review');
const { makeTextFileFallbackCall } = load('./lib/agent/text-file-fallback');
const brief = '生成一个 HTML 动画';
const html = '<!doctype html><html><head><style>@keyframes move { to { transform: translateX(300px) } } div {width:150px;height:110px;background:red;animation:move 2s linear infinite}</style></head><body><div></div></body></html>';
const candidate = makeTextFileFallbackCall({ response: html, instruction: brief, callId: 'test' });
const inspect = (review, signal = new AbortController().signal, remaining = 1000) =>
  inspectAgentHtml(candidate, brief, review, signal, Date.now() + remaining);

test('missing browser, review failure and timeouts preserve a candidate but never assert a runtime pass', async () => {
  assert.equal(candidate.ok, true);
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    for (const review of [undefined, async () => { throw new Error('private diagnostic'); }, () => new Promise(() => {})]) {
      const result = await inspect(review, undefined, 25);
      assert.equal(result.result, candidate);
      assert.equal(result.gap, 'html_runtime');
      assert.doesNotMatch(result.note, /private|已在隔离浏览器试运行/u);
    }
  } finally { clearTimeout(keepAlive); }
});

test('HTML review keeps visual requirements and sends file naming to the file generator only', async () => {
  const cases = [
    ['生成一个 HTML 文件，画一个红色圆形，命名为 repair.html', '画一个红色圆形', false, 'repair.html'],
    ['生成一个 HTML 动画，画一个向右移动的红色圆形，命名为 motion.html', '画一个向右移动的红色圆形', true, 'motion.html'],
    ['创建一个 HTML 文件，页面标题显示 motion.html，背景为蓝色，文件名为“motion.html”', '页面标题显示 motion.html，背景为蓝色', false, 'motion.html'],
    ['生成一个蓝色 HTML 动画，命名为 demo.html', '生成一个蓝色 HTML 动画', true, 'demo.html'],
  ];
  for (const [instruction, expected, animation, filename] of cases) {
    const document = makeTextFileFallbackCall({ response: html, instruction, callId: 'review' });
    assert.equal(document.ok, true);
    assert.equal(JSON.parse(document.call.function.arguments).files[0].filename, filename);
    let observed;
    await inspectAgentHtml(document, instruction, async (input) => {
      observed = [input.brief, input.animation];
      return { runtime: 'pass', motion: 'pass', visual: 'unknown', issues: [] };
    }, new AbortController().signal, Date.now() + 2000);
    assert.deepEqual(observed, [expected, animation]);
  }
});

test('a review cannot turn cancellation into a deliverable or hide failed visual checks', async () => {
  const controller = new AbortController();
  await assert.rejects(inspect(async () => { controller.abort(); return new Promise(() => {}); }, controller.signal), { name: 'AbortError' });
  const review = { runtime: 'pass', motion: 'pass', visual: 'fail', issues: [] };
  const failed = await inspect(async () => review);
  assert.equal(failed.result.ok, false);
  assert.deepEqual(failed.result.htmlIssues, ['visual-mismatch']);
  assert.equal((await inspect(async () => ({ ...review, visual: 'unknown' }))).gap, 'visual_review');
  assert.equal((await inspect(async () => ({ ...review, visual: 'pass' }))).gap, undefined);
});

test('isolated browser samples real frames and catches blank, broken and still HTML before visual review', {
  skip: !browserExecutable() ? 'Local Chromium unavailable' : false, timeout: 70_000,
}, async () => {
  let frameCount = 0;
  const review = createHtmlReviewer(async ({ frames }) => {
    frameCount += frames.length;
    return { status: 'pass', observed: 'synthetic', criterion: 'fixture', reason: 'mocked semantic check' };
  });
  const run = (source, animation = false) => review({ html: source, animation, brief, signal: new AbortController().signal });
  assert.deepEqual((await run('<html><body></body></html>')).issues, ['blank-frame']);
  const broken = await run('<html><body>visible<script>throw Error("private diagnostic")</script></body></html>');
  assert.deepEqual(broken.issues, ['script-error']);
  assert.doesNotMatch(JSON.stringify(broken), /private/u);
  assert.deepEqual((await run('<html><body>Still frame</body></html>', true)).issues, ['still-frame']);
  assert.equal(frameCount, 0);
  const working = await run(html, true);
  assert.deepEqual(working, { runtime: 'pass', motion: 'pass', visual: 'pass', issues: [] });
  assert.equal(frameCount, 3);
});

test('single-subject translation needs consistent direction, a stable subject and three unambiguous frames', () => {
  const { checkTranslation } = load('./lib/agent/html-translation');
  const frame = (x, y, width = 12, extra = false, color = 0) => {
    const rgb = Buffer.alloc(80 * 56 * 3, 255);
    for (let row = y; row < y + 12; row++) {
      for (let col = x; col < x + width; col++) {
        rgb.writeUIntBE(color, 3 * (row * 80 + col), 3);
        if (extra) rgb.writeUIntBE(0, 3 * (row * 80 + col + 30), 3);
      }
    }
    return rgb;
  };
  const assess = (frames, brief = '画一个向右移动的黑色方块') => checkTranslation(brief, frames, 80, 56);
  const right = [frame(5, 6), frame(11, 6), frame(24, 6)];
  assert.deepEqual(assess(right), { status: 'pass', appearance: '画一个黑色方块' });
  assert.equal(assess([...right].reverse()).status, 'fail');
  assert.equal(assess(right, '黑色方块向左平移').status, 'fail');
  assert.equal(assess([frame(8, 4), frame(8, 12), frame(8, 24)], '黑色方块向下移动').status, 'pass');
  assert.equal(assess([frame(8, 24), frame(8, 12), frame(8, 4)], '黑色方块向上移动').status, 'pass');
  for (const frames of [right.slice(0, 2), [right[0], right[2], right[1]], [right[0], right[1], frame(24, 6, 20)],
    [right[0], right[1], frame(24, 6, 12, false, 0xff0000)], [right[0], right[1], frame(24, 12)],
    [5, 11, 24].map(x => frame(x, 6, 12, true)), [frame(0, 6), right[1], right[2]]]) {
    assert.equal(assess(frames).status, 'unknown');
  }
  for (const other of ['不要向右移动的方块', '猫向右移动，狗向左移动', '向右移动的猫逐渐变蓝', '方块来回移动', '小球先向右移动再向左移动']) {
    assert.equal(assess(right, other), undefined);
  }
});

test('isolated browser distinguishes wrong-way movement from a matching translation and keeps the appearance check', {
  skip: !browserExecutable() ? 'Local Chromium unavailable' : false, timeout: 50_000,
}, async () => {
  const inspected = [];
  const review = createHtmlReviewer(async ({ frames, brief, mediaKind }) => {
    inspected.push([frames.length, brief, mediaKind]);
    return { status: 'pass', observed: 'red square', criterion: 'shape', reason: 'fixture' };
  });
  const source = html.replace('height:110px', 'height:150px').replace('move 2s', 'move 5s');
  const run = (direction) => review({ html: source, brief: `画一个向${direction}移动的红色方块`, animation: true, signal: AbortSignal.timeout(15_000) });
  const mismatch = await run('左');
  assert.deepEqual(mismatch.issues, ['wrong-direction']);
  assert.equal(inspected.length, 0);
  const match = await run('右');
  assert.equal(match.direction, 'pass');
  assert.equal(match.visual, 'pass');
  assert.deepEqual(inspected, [[1, '画一个红色方块', 'image']]);
  assert.match((await inspect(async () => match)).note, /主体位移方向与要求一致/u);
  assert.deepEqual((await inspect(async () => mismatch)).result.htmlIssues, ['wrong-direction']);
  assert.equal((await inspect(async () => ({ ...match, visual: 'unknown' }))).gap, 'visual_review');
  const ambiguous = await inspect(async () => ({ ...match, direction: 'unknown' }));
  assert.equal(ambiguous.gap, 'visual_review');
  assert.doesNotMatch(ambiguous.note, /抽检与需求相符/u);
});
