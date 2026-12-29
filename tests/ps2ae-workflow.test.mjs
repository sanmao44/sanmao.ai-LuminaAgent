import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequireSuite } from './ts-require.mjs';

const suite = createTsRequireSuite();
const load = suite(process.cwd());
const { PS2AE_DEFAULT, parsePs2AePlan } = load('./packages/contracts/ps2ae-motion');
const { Ps2AeWorkspace } = load('./components/ps2ae/Ps2AeWorkbench');
const client = load('./lib/ps2ae/client');
const file = name => new File([new Uint8Array(40)], name);
const original = file('poster.psd');
const layer = { id: 15, name: '照片', kind: 1, action: 'bake', parent: 0, depth: 0, canSplitMask: true,
  pixelMask: true, maskDisabled: false, opacity: 255, fill: 255, blendMode: 'normal', bounds: [0,0,50,50] };
const preview = { width: 720, height: 600, total: 1, layers: [layer], name: original.name, revision: 'qa-01' };
const expected = { status: 'completed', message: '已另存', outputs: [
  { status: 'optimized', detail: '已处理', path: 'C:/qa/poster_AE.psd', ticket: 'qa-delivery' },
] };

// Render the real hook against a local stand-in for the two desktop operations.
function studioHarness(files = [original], draft, output = expected, archive) {
  let cursor = 0;
  const calls = [], slots = [];
  const useState = value => {
    const i = cursor++;
    if (!(i in slots)) slots[i] = value;
    return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
  };
  const { usePs2AeStudio } = suite(process.cwd(), {
    react: { useState, useRef: current => useState({ current })[0], useEffect() {} },
    '@/lib/ps2ae/client': {
      ...client,
      async sendDesigns(inputs, signal, plan) {
        assert.equal(signal.aborted, false);
        assert.deepEqual(parsePs2AePlan(JSON.stringify(plan), inputs.length), plan);
        calls.push({ inputs, plan });
        return plan.inspect ? { status: 'inspected', preview } : output;
      },
    },
  })('./components/ps2ae/usePs2AeStudio');
  const render = () => { cursor = 0; return usePs2AeStudio(files, { draft, archive }); };
  const html = () => renderToStaticMarkup(React.createElement(Ps2AeWorkspace, {
    availability: { canLaunch: true }, studio: render(),
  }));
  return { render, calls, html };
}

test('selecting a file does not inspect it and a normal export leads directly to AE handoff', async () => {
  const { render, calls, html } = studioHarness();
  assert.match(html(), /指定分层.*另存分层 PSD/);
  assert.doesNotMatch(html(), /预检|需核对|试移与对比/);
  assert.equal(calls.length, 0);
  assert.equal(render().settings.splitMasks, false);
  await Promise.all([render().run('save'), render().run('save')]);
  assert.deepEqual(calls, [{ inputs: [original], plan: { settings: PS2AE_DEFAULT } }]);
  assert.match(html(), /返回分层.*发送到 AE.*定位文件.*查看处理报告/);
  assert.doesNotMatch(html(), /可以直接另存|指定分层|aria-label="分层与导出"/);
  render().close();
  assert.equal(render().files[0], original);
  assert.match(html(), /上次成品/);
});

test('an explicit layer choice survives returning to the picker without a second read or exporting trial motion', async () => {
  const { render, calls, html } = studioHarness();
  await render().run('check');
  assert.equal(render().tab, 'layers');
  render().pick(layer.id);
  assert.match(html(), /试移与对比/);
  assert.doesNotMatch(html(), /需核对|aria-label="水平位移"/);
  await render().run('move', { id: layer.id, x: 45, y: 20 });
  const rules = [{ id: layer.id, action: 'matte' }];
  render().setRules(rules);
  assert.equal(render().stale, true);
  assert.match(html(), /可直接另存/);
  const plan = { settings: PS2AE_DEFAULT, rules, revision: preview.revision };
  assert.deepEqual(render().savePlan, plan);
  await render().run('save');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2], { inputs: [original], plan });
  render().replace([file('new.psd')]);
  assert.deepEqual(render().savePlan, { settings: PS2AE_DEFAULT });
  assert.equal(render().selected, undefined);
});

test('batch mask extraction requires opt-in and cannot silently follow a replacement source', async () => {
  const batch = [original, file('poster2.psb')];
  const { render, calls, html } = studioHarness(batch);
  assert.doesNotMatch(html(), />指定分层</);
  await render().run('check');
  assert.equal(calls.length, 0);
  const settings = { ...PS2AE_DEFAULT, splitMasks: true };
  render().setSettings(settings);
  assert.match(html(), /副本包含被遮住的原图/);
  await render().run('save');
  assert.deepEqual(calls, [{ inputs: batch, plan: { settings } }]);
  render().replace([file('unrelated.psd')]);
  assert.equal(render().settings.splitMasks, false);
});

test('reselecting a file preserves the chosen mask, search and proof until explicitly replaced', async () => {
  const { render, calls, html } = studioHarness();
  await render().run('check');
  render().pick(layer.id);
  const rules = [{ id: layer.id, action: 'matte' }];
  render().setRules(rules);
  render().setFilter({ query: '照片', type: 'matte' });
  const repeat = new File([original], original.name, { lastModified: original.lastModified });
  render().add([repeat]);
  assert.match(html(), /仍然更换/);
  assert.equal(render().files[0], original);
  assert.deepEqual(render().savePlan.rules, rules);
  render().dismissChange();
  render().changeSource([], '清空选稿');
  assert.match(html(), /会清除 1 项单独设置/);
  render().dismissChange();
  render().changeSource('current', '读取当前文档');
  render().dismissChange();
  render().add([file('other.psd')], true);
  assert.match(html(), /改为批量整理/);
  render().dismissChange();
  assert.equal(calls.length, 1);
  assert.equal(render().filter.query, '照片');
  assert.equal(render().selected.id, layer.id);
  const restored = studioHarness(render().files, render().draft);
  await restored.render().run('save');
  assert.deepEqual(restored.calls[0].plan, { settings: PS2AE_DEFAULT, rules, revision: preview.revision });
  assert.equal(restored.render().selected.id, layer.id);
  render().add([repeat]);
  render().confirmChange();
  assert.equal(render().files[0], repeat);
  assert.equal(render().proof, undefined);
  assert.deepEqual(render().rules, []);
});

test('mixed additions keep same-name versions, skip likely duplicates and allow a deliberate second copy', () => {
  const { render, calls } = studioHarness();
  const repeat = new File([original], original.name, { lastModified: original.lastModified });
  const other = new File([original], original.name, { lastModified: original.lastModified + 1 });
  render().setSettings({ ...PS2AE_DEFAULT, splitMasks: true });
  render().add([repeat, other], true);
  assert.deepEqual(render().files, [original, other]);
  assert.equal(render().files[1], other);
  assert.equal(render().settings.splitMasks, false);
  assert.equal(render().change.duplicate, true);
  render().confirmChange();
  assert.equal(render().files.length, 3);
  assert.equal(render().files[1], repeat);
  assert.equal(render().change, undefined);
  assert.equal(calls.length, 0);
});

test('cancelling Photoshop save keeps the edit ready and is never reported as a failed operation', async () => {
  const { render, calls, html } = studioHarness([original], undefined, { status: 'cancelled', message: '已取消保存' });
  await render().run('check');
  render().setRules([{ id: layer.id, action: 'matte' }]);
  const plan = render().savePlan;
  await render().run('save');
  assert.equal(render().receipt, undefined);
  assert.equal(render().files[0], original);
  assert.deepEqual(render().savePlan, plan);
  assert.equal(calls.length, 2);
  assert.match(html(), /已取消保存，选稿和分层设置已保留/);
  assert.doesNotMatch(html(), /处理失败|下载脚本/);
  const Message = load('./components/ps2ae/Ps2AeTaskMessage').default;
  for (const status of ['cancelled', 'failed']) {
    const mark = renderToStaticMarkup(React.createElement(Message, {
      task: { taskId: 'cancel-task', status, inputFiles: [original.name], reply: { status: 'cancelled', message: '已取消保存' } },
    }));
    assert.match(mark, /已取消.*返回选稿/);
    assert.doesNotMatch(mark, /处理失败|发送到 AE/);
  }
});

test('the current conversation can reopen its last saved workspace output without a second save or a second AE import', async () => {
  const archive = { remember: output => { archive.last = output; } };
  const first = studioHarness([original], undefined, expected, archive);
  await first.render().run('save');
  assert.ok(first.render().saved);
  archive.last.history.set('qa-delivery', {settings:{fps:25, duration:10}, reply:{status:'imported',message:'导入完成'}});
  const next = file('next.psd');
  const second = studioHarness([next], undefined, expected, archive);
  second.render().recall();
  assert.match(second.html(), /AE 已导入/);
  assert.doesNotMatch(second.html(), /发送到 AE<\/button>/);
  assert.equal(second.render().saved, false);
  second.render().close();
  assert.equal(second.render().files[0], next);
  assert.equal(second.calls.length, 0);
  assert.equal(first.calls.length, 1);
  assert.equal(studioHarness([next]).render().recall, undefined);
});

test('the same chooser protects attached designs and never merges two files in a single native pick', () => {
  const { chooseDesigns } = load('./components/ps2ae/usePs2AeStudio');
  const other = new File([original], original.name, {lastModified:original.lastModified});
  const direct = chooseDesigns([], [original, other]);
  assert.equal(direct.files.length, 2);
  assert.equal(direct.change, undefined);
  const later = chooseDesigns([original], [other]);
  assert.equal(later.files.length, 1);
  assert.equal(later.files[0], original);
  assert.equal(later.change.next[1], other);
  assert.equal(later.change.duplicate, true);
});

test('current Photoshop document export remains revision-bound after changing the source', async () => {
  const { render, calls } = studioHarness();
  render().setSettings({ ...PS2AE_DEFAULT, splitMasks: true });
  await render().run('readCurrent');
  assert.deepEqual(calls[0], { inputs: [], plan: { settings: PS2AE_DEFAULT, current: true, inspect: true } });
  const plan = { settings: PS2AE_DEFAULT, current: true, revision: preview.revision };
  assert.deepEqual(render().savePlan, plan);
  await render().run('save');
  assert.deepEqual(calls[1], { inputs: [], plan });
  render().replace([]);
  await render().run('save');
  assert.equal(calls.length, 2);
});
