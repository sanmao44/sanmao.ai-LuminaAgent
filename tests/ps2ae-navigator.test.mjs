import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { createTsRequireSuite } from './ts-require.mjs';

const load = createTsRequireSuite()(process.cwd());
const { readPs2AeScript } = load('./lib/ps2ae/scripts');
const program = new vm.Script((await readPs2AeScript('navigator')).replace(/^\uFEFF?#target[^\n]+/, ''));
const { view, zoomAt, pan, focusBox } = program.runInNewContext();
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} should be ${b}`);

test('navigator keeps the pixel under the pointer and bounds both axes, including letterboxed artwork', () => {
  for (const [width, height] of [[870, 1218], [3840, 2160], [60, 2700], [2700, 60]]) {
    const project = focus => view(width, height, 376, 244, focus);
    const full = project(null);
    const px = full.x + 0.4 * width * full.k, py = full.y + 0.45 * height * full.k;
    const enlarged = project(zoomAt(full, px, py, 4));
    near((px - enlarged.x) / enlarged.k, width * 0.4);
    near((py - enlarged.y) / enlarged.k, height * 0.45);
    assert.equal(project(zoomAt(enlarged, px, py, 1000)).zoom, 32);
    assert.equal(zoomAt(enlarged, px, py, 0.25), null);
    for (const sign of [-1, 1]) {
      const panned = project(pan(enlarged, sign * 1e6, sign * 1e6));
      for (const [origin, gap] of [[panned.x, 376 - width * panned.k], [panned.y, 244 - height * panned.k]]) {
        near(origin - 2, sign === 1 ? Math.max(0, gap) : Math.min(0, gap));
      }
    }
  }
});

test('focus selected fits a small layer without cropping and does not drift on resize', () => {
  const box = [340, 420, 400, 440];
  const focus = focusBox(view(870, 1218, 376, 244, null), box);
  for (const [w, h] of [[376, 244], [660, 350], [376, 244]]) {
    const z = view(870, 1218, w, h, focus);
    near(z.x + z.k * 370, z.cx); near(z.y + z.k * 430, z.cy);
    assert.ok(z.zoom > 4 && z.zoom <= 32);
    assert.ok(z.k * 60 < w && z.k * 20 < h);
  }
});

// Run the actual downloadable palette against a small ScriptUI/AE host. As in AE
// 24.6, the same native wheel step calls both onChanging and onChange.
function palette(setup) {
  const controls = [];
  class Control {
    constructor(type, data) {
      this.type = type; this.text = typeof data === 'string' ? data : '';
      this.value = type === 'slider' ? data : false;
      this.preferredSize = {}; this.minimumSize = {}; this.maximumSize = {}; this.size = [404, 304];
      this.events = {}; this.items = []; this.layout = { layout() {}, resize() {} };
      if (Array.isArray(data)) data.forEach(item => this.add('item', item));
    }
    add(type, bounds, data) {
      if (type === 'item') {
        const item = { text: bounds, index: this.items.length };
        this.items.push(item); return item;
      }
      const control = new Control(type, data); controls.push(control); return control;
    }
    set selection(i) { this.selected = this.items[i]; }
    get selection() { return this.selected; }
    removeAll() { this.items = []; this.selected = null; }
    revealItem() {}
    addEventListener(name, fn) { this.events[name] = fn; }
    center() {}
    show() {}
  }
  class CompItem {
    constructor() {
      this.name = '稿件'; this.id = 1; this.width = 800; this.height = 600; this.time = 0;
      this.layers = [[390, 290, 20, 20], [0, 0, 800, 600]].map(([x, y, width, height], i) => ({
        id: i + 2, name: i ? '背景' : '小字', enabled: true, source: {}, inPoint: 0, outPoint: 1,
        width, height, containingComp: this,
        property: () => ({ property: key => ({ valueAtTime: () => ({
          'ADBE Anchor Point': [0, 0], 'ADBE Position': [x, y], 'ADBE Scale': [100, 100], 'ADBE Rotate Z': 0,
        })[key] }) }),
      }));
      this.numLayers = this.layers.length;
    }
    layer(i) { return this.layers[i - 1]; }
  }
  const project = { activeItem: new CompItem() };
  if (setup) setup(project.activeItem);
  const win = program.runInNewContext({ Window: Control, Panel: class {}, TextLayer: class {}, CompItem,
    TrackMatteType: { ALPHA: 1 }, app: { project } });
  const button = label => controls.find(c => c.type === 'button' && c.text.startsWith(label));
  const canvas = controls.find(c => c.type === 'slider');
  const list = controls.find(c => c.type === 'listbox');
  const send = (name, x, y) => canvas.events[name]({ clientX: x, clientY: y, button: 0, preventDefault() {} });
  function wheel(steps, x = 202, y = 152) {
    send('mousemove', x, y); canvas.value -= steps; canvas.onChanging(); canvas.onChange();
  }
  function click(x, y) { send('mousedown', x, y); send('mouseup', x, y); }
  const mode = controls.find(c => c.type === 'dropdownlist' && c.items.some(i => i.text === '独立遮罩'));
  return { button, canvas, list, send, click, wheel, win, mode, comp: project.activeItem };
}

test('the matte filter jumps straight to either member without changing visibility or selecting a stale pair', () => {
  const { button, list, mode, comp } = palette(root => {
    const file = { name:'Lab.psd', fsName:'C:/Lab.psd', exists:true };
    root.layers = ['蒙版 · Alpha', '原图', '外观'].map((role, i) => ({
      ...root.layers[0], name:role+' [PS2AE 52]', id:i+10, enabled:i===1, source:{ file },
    }));
    root.numLayers = root.layers.length;
    root.openInViewer = () => {};
    Object.defineProperty(root, 'selectedLayers', {get: () => root.layers.filter(layer => layer.selected)});
    Object.assign(root.layers[1], {hasTrackMatte:true, trackMatteLayer:root.layers[0], trackMatteType:1});
  });
  const [mask, art, view] = comp.layers;
  mode.selection=7;
  mode.onChange();
  assert.equal(list.items.length,1);
  assert.match(list.selection.text,/遮罩/);
  button('选中蒙版').onClick();
  assert.equal(comp.selectedLayers[0],mask);
  button('选中原图').onClick();
  assert.deepEqual(comp.selectedLayers,[art]);
  assert.deepEqual(comp.layers.map(layer => layer.enabled),[false,true,false]);
  button('选中蒙版').onClick();
  art.enabled=false; view.enabled=true;
  button('选中原图').onClick();
  assert.deepEqual(comp.selectedLayers,[mask]);
  button('刷新').onClick();
  assert.equal(button('选中原图').enabled,false);
  assert.match(list.selection.text,/原外观/);
  mode.selection=0;
  mode.onChange();
  assert.ok(button('定位图层'));
  assert.equal(button('同合成多选').enabled,false);
});

test('native wheel is counted once; pan does not pick, and a subsequent click selects the moved layer', () => {
  const { button, list, send, click, wheel } = palette();
  const fit = button('全图');
  wheel(6); assert.equal(fit.text, '全图 4×');
  send('mousedown', 202, 152); send('mousemove', 242, 122); send('mouseup', 272, 102);
  assert.equal(button('清除定位').enabled, false);
  click(272, 102); assert.match(list.selection.text, /小字/);
  click(272, 102); assert.match(list.selection.text, /背景/);
  wheel(-3, 272, 102); assert.equal(fit.text, '全图 2×');
  click(272, 102); assert.match(list.selection.text, /小字/);
  button('刷新').onClick(); assert.equal(fit.text, '全图 2×');
  assert.equal(button('清除定位').enabled, true);
  button('聚焦所选').onClick(); assert.equal(fit.text, '全图 24×');
  fit.onClick(); assert.equal(fit.text, '全图 1×');
  assert.match(list.selection.text, /小字/);
});

test('bounds, release outside the panel, tiny pointer jitter and overlapping layers stay predictable', () => {
  const { button, canvas, list, send, click, wheel, win } = palette();
  const fit = button('全图');
  for (let i = 0; i < 10; i++) wheel(6);
  assert.equal(fit.text, '全图 32×');
  wheel(-3); assert.equal(fit.text, '全图 16×');
  send('mousedown', 202, 152); send('mouseout', 450, 450); send('mouseup', 202, 152);
  assert.equal(button('清除定位').enabled, false);
  send('mousedown', 202, 152); send('mousemove', 204, 153); send('mouseup', 203, 152);
  assert.equal(button('清除定位').enabled, true);
  canvas.size = [804, 604]; win.onResize(); click(402, 302);
  assert.match(list.selection.text, /小字/);
  button('清除定位').onClick(); assert.equal(fit.text, '全图 16×');
  for (let i = 0; i < 10; i++) wheel(-6);
  assert.equal(fit.text, '全图 1×');
  button('+').onClick(); assert.equal(fit.text, '全图 1.3×');
  button('−').onClick(); assert.equal(fit.text, '全图 1×');
});
