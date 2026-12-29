import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import vm from 'node:vm';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { PS2AE_DEFAULT, PS2AE_PRESETS, parsePs2AePlan } = load('./packages/contracts/ps2ae-motion');
const { parsePs2AeTree } = load('./lib/ps2ae/preview');
const { layerAtPoint, ruleProblem, comparePs2AeLayers, filterPs2AeLayers, trialOffset, handoffTip,
  fidelitySummary, inspectionTags, needsReview } = load('./lib/ps2ae/layer-inspection');
const { motion, fidelity, detail } = PS2AE_PRESETS;

test('the Photoshop bridge finishes on a complete split receipt even when the Adobe process keeps stdout open',
  { skip: process.platform !== 'win32', timeout: 5000 }, async () => {
    let reads = 0;
    const desktop = createTsRequire(process.cwd(), {
      './photoshop-discovery': { discoverPhotoshopExecutable: async () => null },
      './after-effects': { createAeSender: () => () => assert.fail('unexpected AE request') },
      './preview': { readPs2AeInspection: async () => { reads++; return { status:'inspected' }; } },
      'node:child_process': { spawn() {
        const child = Object.assign(new EventEmitter(), {
          stdin: new PassThrough(), stdout: new PassThrough(), unref() {}, kill() { assert.fail('PS must stay open'); },
        });
        setImmediate(() => {
          child.stdout.write('Adobe startup\r\nRE');
          child.stdout.write('ADY\r\nRES');
          child.stdout.write('ULT:' + Buffer.from('INSPECTED').toString('base64'));
          assert.equal(reads,0);
          child.stdout.write('\r\n');
        });
        return child;
      } },
    })('./lib/ps2ae/desktop').ps2AeDesktop;
    const result = await desktop.launch(new AbortController().signal, undefined, { settings:motion,current:true,inspect:true });
    assert.equal(result.status,'inspected');
    assert.equal(reads,1);
  });
const host = { app: {} };
const parts = await Promise.all(['matte-layout', 'plan', 'proof'].map(name => readFile(new URL('../lib/ps2ae/scripts/' + name + '.jsxinc', import.meta.url), 'utf8')));
const { plan, proof } = vm.runInNewContext(parts.join('\n') + '\n({plan:PSAEPlan,proof:PSAEProof})', host);
const rect = [0, 0, 1280, 800];
const layer = (id, extra = {}) => ({ id, kind: 1, visible: true, name: '图层 ' + id, clip: false,
  mode: 'normal', fill: 255, opacity: 255, bounds: [50, 170, 120, 200], ...extra });
const group = (id, children, extra = {}) => layer(id, { kind: 7, mode: 'passThrough', name: '按钮', children, ...extra });
const artwork = () => [
  group(1, [layer(2, { kind: 3, name: 'Label' }), layer(3, { name: '底板' })]),
  layer(4, { visible: false }), layer(5, { clip: true }), layer(6), layer(7, { kind: 3, fx: true }),
];
const build = (settings, rules = [], children = artwork()) => plan.build({ id: 0, rect, children }, { settings, rules });
const labels = (settings, rules = [], children = artwork()) => proof.projection(children, 1280, 800, { settings, rules });

test('the standalone export entry runs without a proof request or a preview module', async () => {
  const entry = await readFile(new URL('../lib/ps2ae/scripts/entry.jsxinc', import.meta.url), 'utf8');
  const calls = [];
  const program = '(function(localFolders, desktop) {\n' + entry + '\n})(null, true);';
  const result = vm.runInNewContext(program, {
    app:{ documents:[] }, File:{ openDialog: () => ({ name:'原稿.psd' }) },
    PSAE:{ processFile(file, folder, log, request) {
      calls.push(file.name);
      assert.deepEqual(Object.keys(request.settings), []);
      return { file:'D:/原稿_AE.psd', notes:[], smart:3, texts:1, groups:2, removed:0 };
    } },
  });
  assert.deepEqual(calls,['原稿.psd']);
  assert.match(decodeURIComponent(result),/^optimized\tD:\/原稿_AE\.psd\t.*3 个智能对象.*2 个组/);
});
const action = (id, action) => ({ id, action });

test('explicitly scoped local preflights reject stale, mixed, unlimited and executable parameters', () => {
  const base = { settings: motion, inspect: true, revision: 'doc-7', rules: [action(1, 'group')] };
  const parse = (changes, count = 1) => parsePs2AePlan(JSON.stringify({ ...base, ...changes }), count);
  assert.equal(parsePs2AePlan(null, 1), undefined);
  assert.deepEqual(parse({}), base);
  assert.ok(parse({ current: true }, 0));
  assert.ok(parse({ move: { id: 2, x: -15, y: 40 } }));
  for (const move of [
    { id: 5, x: -20, y: 1, stack: true }, { id: 5, x: 0, y: 0, hide: true },
    { id: 2, x: 0, y: 0, stack: true, hide: true },
  ]) assert.deepEqual(parse({ move }).move, move);
  assert.ok(parse({ inspect: undefined, revision: undefined, rules: undefined }, 16));
  assert.equal(parse({}, 0), null);
  assert.equal(parse({}, 2), null);
  assert.equal(parse({ current: true }), null);
  assert.equal(parse({ current: true, inspect: undefined, revision: undefined, rules: undefined }, 0), null);
  for (const changes of [
    { settings: { ...motion, mode: 'custom' } }, { settings: { ...motion, keepHidden: 1 } },
    { settings: { ...motion, path: 'c:/example' } }, { settings: {} }, { inspect: false }, { current: false },
    { move: { id: 1, x: 0, y: 0 } }, { move: { id: 1, x: 1.1, y: 1 } }, { move: { id: 1, x: 30001, y: 1 } },
    { move: { id: 0, x: 1, y: 1 } }, { move: { id: 1, x: 1, y: 1, script: 'run' } },
    { move: { id: 1, x: 1, y: 0, hide: true } }, { move: { id: 1, x: 0, y: 0, hide: false } },
    { move: { id: 1, x: -1, y: 3, stack: [1, 2] } }, { move: { id: 1, x: 1, y: 0, hide: 1 } },
    { move: { id: 1, x: 1, y: 0, stack: false } }, { move: { id: 1, x: 0, y: 0, stack: true } },
    { inspect: undefined, move: { id: 1, x: 1, y: 2 } }, { revision: undefined }, { revision: 'abc-1\n' },
    { rules: [action(-1, 'protect')] }, { rules: [action(1, 'exec')] }, { rules: [action(1, 'protect'), action(1, 'group')] },
    { rules: Array.from({ length: 65 }, (_, i) => action(i + 1, 'protect')) }, { source: '\\\\work\\art.psd' },
  ]) assert.equal(parse(changes), null, JSON.stringify(changes));
  assert.equal(parsePs2AePlan(' '.repeat(4100) + '{}', 1), null);
});

test('fidelity keeps the current appearance until the user explicitly requests a matte', () => {
  assert.equal(PS2AE_DEFAULT, fidelity);
  for (const preset of Object.values(PS2AE_PRESETS)) assert.equal(preset.splitMasks, false);
  const old = { ...fidelity };
  delete old.splitMasks;
  assert.deepEqual(parsePs2AePlan(JSON.stringify({settings:old}), 1).settings, fidelity);
  const mask = {mask:true,pixelMask:true,maskEnabled:true,maskDensity:189,maskFeather:9};
  const request = [action(2,'matte')];
  const layers = [group(1,[layer(2,mask),layer(3,mask)],{opacity:195})];
  const plan = labels(fidelity,request,layers);
  assert.equal(plan[1], 'panel');
  assert.equal(plan[2], 'matte');
  assert.equal(plan[3], 'bake');
  const panel = group(2,[layer(6,{kind:3}),layer(7)],mask);
  assert.equal(build(fidelity,request,[panel]).ops[0].renderSource,true);
  assert.equal(build(motion,request,[panel]).ops[0].renderSource,false);
  assert.equal(labels(fidelity,request,[panel])[6],'retain');
  const batch = { ...fidelity,splitMasks:true };
  assert.equal(labels(batch,[],[layer(2,mask)])[2], 'matte');
  assert.equal(labels(batch,[action(2,'protect')],[layer(2,mask)])[2], 'retain');
  for (const extra of [{maskEnabled:false},{visible:false},{kind:3},{kind:2},{vectorMask:true},
    {fx:true},{linked:true},{lock:true},{fill:0},{opacity:0},{filters:true},{mode:'overlay'},{bounds:[0,0,0,0]}]) {
    assert.notEqual(labels(batch,[],[layer(2,{...mask,...extra})])[2], 'matte');
  }
  assert.notEqual(labels(batch,[],[layer(9,{clip:true}),layer(2,mask)])[2],'matte');
  assert.notEqual(labels(batch,[],[group(2,[layer(3,{mode:'multiply'})],mask)])[2],'matte');
  const doc={name:'Test',width:{as:()=>1280},height:{as:()=>800}};
  assert.throws(()=>proof.check(doc, {rules:request}, [layer(9,{clip:true}),layer(2,mask)]),/遮罩/);
  assert.throws(()=>proof.check(doc, {rules:[...request,action(6,'protect')]}, [panel]),/冲突/);
  assert.throws(()=>proof.check(doc, {rules:request}, [layer(2,{...mask,maskEnabled:false})]),/遮罩/);
  assert.ok(proof.check(doc,{rules:request},[layer(2,mask)]));
  for (const nested of [
    [layer(9,{clip:true}),group(4,[layer(2,mask)])],
    [group(4,[layer(2,mask)],{clip:true}),layer(9)],
    [group(4,[layer(2,mask)],{mask:true})],
    [group(4,[layer(2,mask)],{visible:false})],
  ]) {
    assert.throws(()=>proof.check(doc,{rules:request},nested),/遮罩/);
    assert.notEqual(labels(batch,[],nested)[2],'matte');
  }
  assert.equal(labels(batch,[],layers)[2],'matte');
  assert.equal(labels(batch,[],layers)[3],'matte');
});

test('a second fidelity pass protects the two hidden matte sources without protecting ordinary hidden layers', () => {
  const trio = group(1, [
    layer(4,{name:'蒙版 · Alpha [PS2AE 8]',visible:false}),
    layer(5,{name:'原图 [PS2AE 8]',visible:false}), layer(6,{name:'外观 [PS2AE 8]'}),
  ]);
  const p = build(fidelity,[],[group(7,[trio,layer(10,{visible:false})],{mask:true})]);
  assert.deepEqual([...p.remove],[10]);
  assert.equal(p.ops[0].children[0].type,'retain');
  trio.children[1].name='原图 [PS2AE 9]';
  assert.deepEqual([...build(fidelity,[],[trio]).remove],[4,5]);
});

test('mask previews accept separate motion only for temporary copies and expose feather, density and linking', () => {
  const parse = move => parsePs2AePlan(JSON.stringify({settings:fidelity,inspect:true,revision:'d-a',
    rules:[action(1,'matte')],move:{id:1,x:25,y:0,...move}}),1);
  for (const m of [{mask:'move'},{mask:'content'},{mask:'disable',x:0}]) assert.equal(parse(m).move.mask,m.mask);
  for (const m of [{mask:'disable'},{mask:'move',x:0},{mask:'content',stack:true},{mask:'move',hide:true},
    {mask:'enable'},{mask:1},{mask:'content',hide:true,x:0}]) assert.equal(parse(m),null);
  const t = '400\t300\t1\td-a\tTest\n1\t0\t0\t1\t6184\tmatte\t5\t5\t105\t105\t0\tnormal\t255\t255\t189\t900\tGlow';
  const p = parsePs2AeTree(t), layer=p.layers[0];
  assert.equal(layer.canSplitMask,true);
  assert.equal(fidelitySummary(p),'预计独立遮罩 1 组');
  assert.equal(fidelitySummary({...p,total:2}),'');
  assert.equal(fidelitySummary({...p,total:4,layers:[{action:'bake'},{action:'decoration'},{action:'text'},{action:'matte',hidden:true}]}),
    '预计合并外观 1 处 · 文字 1 层 · 归并 1 层装饰');
  assert.match(inspectionTags(layer),/未链接.*浓度 74%.*羽化 9 px/);
  assert.match(handoffTip(layer,false), /预合成/);
  assert.equal(ruleProblem(p.layers,[],layer,'matte'), '');
  assert.equal(filterPs2AeLayers(p.layers,'','matte').length,1);
  const disabled = parsePs2AeTree(t.replace('6184\tmatte','1064\tbake')).layers[0];
  assert.match(inspectionTags(disabled),/已停用/);
  assert.ok(ruleProblem([disabled],[],disabled,'matte'));
  assert.equal(comparePs2AeLayers(p,parsePs2AeTree(t.replace('189','188'))).changed.get(1),'效果');
  for (const bad of [t.replace('6184','1064'),t.replace('6184','6188'),t.replace('189','256'),
    t.replace('900','-1'),t.replace('6184','9999'),t.replace('6184','0')]) assert.throws(()=>parsePs2AeTree(bad));
});

test('fidelity groups repeating small dial marks but keeps chart bars, manual rules, masks and clipping independent', () => {
  const ticks=Array.from({length:12},(_,i)=>layer(i+1,{name:'刻度 '+(i+1),bounds:[i*20,2,i*20+4,8]}));
  const compact=build(fidelity,[],ticks);
  assert.equal(compact.ops.length,1);
  assert.equal(compact.ops[0].stack.length,12);
  assert.equal(labels(fidelity,[],ticks)[1],'decoration');
  assert.equal(build(fidelity,[action(6,'protect')],ticks).ops.length,12);
  assert.equal(build(fidelity,[],ticks.map(n=>({...n,name:'柱子 '+n.id}))).ops.length,12);
  for(const set of [motion,detail,{...fidelity,keepNames:true}]) assert.equal(build(set,[],ticks).ops.length,12);
  for(const extra of [{mask:true},{fx:true},{opacity:100},{mode:'screen'},{bounds:[0,0,100,110]}])
    assert.equal(build(fidelity,[],ticks.map(n=>({...n,...extra}))).ops.length,12);
  const combined = group(20,[layer(21),layer(22)],{mask:true,pixelMask:true,maskEnabled:true});
  assert.equal(labels(fidelity,[],[combined])[20],'bake');
  combined.children.push(layer(23,{bounds:[150,100,190,141]}));
  const split=build(fidelity,[],[combined]).ops[0];
  assert.equal(split.type,'split');
  assert.deepEqual(Array.from(split.split.maskEnds),[2,3]);
});

test('fidelity avoids extra copies of plain pixels and keeps simple clip stacks directly editable', () => {
  const stack = [layer(3,{clip:true,opacity:173}),layer(4)];
  assert.equal(build(fidelity,[],stack).ops[0].directClip,true);
  assert.equal(labels(fidelity,[],[layer(3)])[3],'keep');
  assert.equal(labels(fidelity,[],[layer(3,{fx:true})])[3],'bake');
  assert.equal(labels(fidelity,[],[layer(3,{mode:'screen'})])[3],'smart');
  for (const more of [{lock:true},{mask:true},{filters:true},{fx:true},{fill:128},{kind:4},{mode:'multiply'}]) {
    for (const side of [0,1]) {
      const p=build(fidelity,[],stack.map((n,i)=>i===side?{...n,...more}:n));
      assert.equal(p.ops[0].type,'bake');
      assert.equal(p.ops[0].directClip,false);
    }
  }
});

test('the three Photoshop presets project the same operations used for the delivered PSD', () => {
  const first = labels(motion), fine = labels(detail), flat = labels(fidelity);
  assert.deepEqual([first[1],first[2],first[3],first[4],first[5],first[6],first[7]],
    ['panel','text','keep','retain','retain','retain','dual']);
  assert.deepEqual([fine[1], fine[3], fine[7]], ['panel','keep','text']);
  assert.deepEqual([flat[1], flat[4], flat[5], flat[6], flat[7]], ['unwrap','remove','inside','bake','bake']);
  assert.equal(build(motion).removed, 0);
  assert.equal(build(fidelity).removed, 1);
  assert.equal(build(detail).ops[0].keepName, true);
  assert.equal(build({ ...motion, keepText: false }).ops.find(op => op.base.id === 6).type, 'retain');
});

test('a requested component can contain a caption and clips, but cannot absorb protected content or ungroup a masked panel', () => {
  const merge = [action(1, 'composite')];
  const c = labels(motion, merge, [group(1,[layer(2,{kind:3}),layer(3,{clip:true}),layer(4)])]);
  assert.deepEqual([c[1],c[2],c[3],c[4]], ['bake','inside','inside','inside']);
  assert.equal(labels(motion, merge, [group(1,[layer(2),layer(3,{visible:false})])])[1], 'panel');
  assert.equal(labels(motion, [...merge,action(2,'protect')])[1], 'panel');
  assert.equal(labels(motion, [action(1,'ungroup')])[1], 'unwrap');
  for (const preset of [motion, detail, fidelity]) {
    for (const effects of [{mask:true},{opacity:125},{fx:true},{filters:true},{mode:'multiply'}]) {
      assert.equal(labels(preset, [action(1,'ungroup')], [group(1,[layer(2)],effects)])[1], 'panel');
    }
  }
  assert.equal(labels(fidelity, [action(1,'group')])[1], 'panel');
  assert.equal(labels(motion, [], [group(1,[layer(2),layer(3)],{name:'[拆组] 按钮'})])[1], 'unwrap');
  const hiddenClip = [layer(1,{clip:true}),layer(2,{visible:false}),layer(3)];
  const kept = build(fidelity,[action(1,'protect')],hiddenClip);
  assert.deepEqual([...kept.remove], []);
  assert.equal(kept.ops[0].type, 'retain');
  assert.equal(kept.ops[1].base.id, 3);
});

test('reopening checks the structure and visibility of protected subtrees even when a change is not visible', () => {
  const p = build(motion, [action(1,'protect')]);
  const kept = plan.retained(p.ops,p.rules,[]);
  assert.deepEqual(Object.keys(kept), ['1','4','5','6']);
  plan.verifyRetained(kept[1], artwork()[0]);
  for (const change of [n => n.children.pop(), n => n.children.reverse(), n => n.children[0].name = 'new',
    n => n.children[0].visible = false, n => n.children[0].clip = true, n => n.children[0].kind = 5]) {
    const different = artwork()[0];
    change(different);
    assert.throws(() => plan.verifyRetained(kept[1],different), /保护图层/);
  }
});

test('a revision is scoped to a Photoshop document or stable staged content and fails closed on changed layer IDs', () => {
  const doc = { id: 11, name: '海报.psd', width: { as: () => 1280 }, height: { as: () => 800 } };
  const rev = proof.revision(doc, artwork(), true), changed = { ...doc, id: 12 };
  assert.equal(proof.check(doc, { current: true, revision: rev }, artwork()), rev);
  assert.throws(() => proof.check(changed, { current:true,revision:rev }, artwork()), /重新读取图层/);
  assert.equal(proof.revision(doc, artwork(), false), proof.revision(changed, artwork(), false));
  const moved = artwork();
  moved[0].children[0].bounds[0] += 20;
  assert.notEqual(proof.revision(doc, moved, true), rev);
  const check = rules => proof.check(doc, { current:true,revision:rev,rules }, artwork());
  assert.throws(() => check([action(100,'protect')]), /重新读取图层/);
  assert.throws(() => check([action(3,'composite')]), /重新读取图层/);
  assert.throws(() => check([action(1,'protect'),action(3,'protect')]), /冲突/);
});

test('motion preserves simple PS shapes and pixels while masked effects still use the appearance fallback', () => {
  const shape = { kind:4, mask:true, vectorMask:true };
  const sample = [layer(1,shape), layer(2,{ ...shape, fx:true }), layer(3,{ ...shape, pixelMask:true }),
    layer(4,{ kind:1, mask:true, vectorMask:true }), layer(5,{ mask:true, pixelMask:true }), layer(6),
    layer(7,{ ...shape, filters:true }), layer(8,{ ...shape, filterMask:true })];
  assert.deepEqual(Object.values(labels(motion, [], sample)), ['keep','bake','bake','keep','bake','keep','bake','bake']);
  assert.equal(labels(fidelity, [], sample)[1], 'bake');
  assert.equal(labels(detail, [], sample)[3], 'keep');
  assert.equal(labels(motion, [action(5,'protect')], sample)[5], 'retain');
});

test('clipping trials resolve siblings only, including nested folders but not orphan clips', () => {
  const clip = id => layer(id, {clip:true});
  const chains = proof.clipChains([group(1, [clip(2), clip(3), layer(4), clip(5)]), layer(6),
    group(7, [clip(8), layer(9)], {clip:true}), layer(10)]);
  assert.deepEqual(Array.from(chains[2], l => l.id), [2,3,4]);
  assert.equal(chains[2], chains[4]);
  assert.deepEqual(Array.from(chains[8], l => l.id), [8,9]);
  assert.deepEqual(Array.from(chains[7], l => l.id), [7,10]);
  assert.equal(chains[5], undefined);
  assert.equal(chains[6], undefined);
});

test('a real clipping base constrains picking and the layer filters expose masks, opacity, fill and blend mode', () => {
  const report = [
    '400\t300\t5\tw-a\tPoster',
    '1\t0\t0\t7\t1\tpanel\t0\t0\t400\t300\t0\tpassThrough\t255\t255\tShape',
    '2\t1\t1\t1\t4\tretain\t0\t0\t400\t300\t3\tmultiply\t128\t0\tGlint',
    '3\t1\t1\t4\t72\tretain\t40\t40\t100\t100\t3\tnormal\t255\t255\tBadge',
    '4\t1\t1\t5\t824\tbake\t20\t200\t220\t300\t0\tnormal\t255\t255\tCard',
    '5\t0\t0\t1\t0\tkeep\t0\t0\t400\t300\t0\tnormal\t255\t255\tBackdrop',
  ].join('\n');
  const p = parsePs2AeTree(report), layers = p.layers;
  const find = (filter, query = '') => filterPs2AeLayers(layers, query, filter).map(l => l.name);
  assert.deepEqual(find('clip'), ['Glint','Badge']);
  assert.deepEqual(find('mask'), ['Badge','Card']);
  assert.deepEqual(find('vector'), ['Badge']);
  assert.deepEqual(find('color'), ['Glint']);
  assert.deepEqual(find('smart'), ['Card']);
  assert.deepEqual(find('all','正片叠底 glint'), ['Glint']);
  assert.deepEqual(find('all','矢量蒙版'), ['Badge']);
  assert.match(inspectionTags(layers[1]), /正片叠底.*不透明度 50%.*填充 0%.*剪贴层/);
  assert.match(inspectionTags(layers[3]), /外链智能对象.*像素蒙版.*智能滤镜.*锁定/);
  assert.ok(needsReview(layers[1]));
  assert.equal(layerAtPoint(layers,10,10).id,1);
  assert.equal(layerAtPoint(layers,70,70).id,2);
  assert.equal(layerAtPoint(layers,70,70,2).id,3);
  assert.match(handoffTip(layers[1],false), /扫光/);
  assert.match(handoffTip({ ...layers[2],clipBase:0,action:'keep' },false), /修剪/);
  assert.match(handoffTip({ ...layers[3],linked:false },false), /并入透明度/);
  const next = parsePs2AeTree(report.replace('multiply\t128','screen\t127'));
  assert.equal(comparePs2AeLayers(p,next).changed.get(2),'效果');
  for (const bad of [
    report.replace('3\tmultiply','1\tmultiply'), report.replace('3\tnormal','0\tnormal'),
    report.replace('multiply','bad mode'),report.replace('multiply\t128','multiply\t256'),
    report.replace('128\t0','128\t-1'),report.replace('824\tbake','1024\tbake'),
  ]) assert.throws(() => parsePs2AeTree(bad));
});

const tree = [
  '1280\t800\t4\tabc-4\t' + encodeURIComponent('海报 & A.psd'),
  '1\t0\t0\t7\t1\tpanel\t0\t0\t200\t200\t0\tpassThrough\t255\t255\tButton',
  '2\t1\t1\t3\t136\tdual\t5\t6\t55\t66\t0\tnormal\t255\t255\tLabel',
  '3\t1\t1\t1\t2\tretain\t0\t0\t200\t200\t0\tnormal\t255\t255\tBackup',
  '4\t1\t1\t1\t0\tsmart\t0\t0\t200\t200\t0\tnormal\t255\t255\t',
].join('\r\n');
test('the bounded layer report supports Chinese filenames and blank labels, rejects malformed trees and unknown operations', () => {
  const p = parsePs2AeTree('\uFEFF'+tree+'\r\n');
  assert.equal(p.name,'海报 & A.psd');
  assert.equal(p.layers[3].name,'');
  for (const bad of [tree.replace('abc-4','x'),tree.replace('dual','script'),tree.replace('4\t1\t1','2\t1\t1'),
    tree.replace('2\t1\t1','2\t9\t1'),tree.replace('2\t1\t1','2\t1\t2'),tree.replace('\t800\t4','\t800\t5'),
    tree.replace('Label','%XX'),tree.replace('Label','a'.repeat(161)),tree.replace('\t7\t1\tpanel','\t7\t0\tpanel')]) {
    assert.throws(() => parsePs2AeTree(bad));
  }
});

test('preview boxes fit the visible button, ignoring full-frame folder bounds, hidden art, clipping overlays and adjustments', () => {
  const root = group(1, [
    group(2, [layer(3, { bounds: [127,587,290,616] }), layer(4, { bounds: [96,560,430,644] })], { bounds: rect }),
    layer(5, { visible: false, bounds: rect }), layer(6, { kind:2, bounds:rect }),
    layer(7, { clip:true, bounds:rect }), layer(8, { bounds: [356,596,400,603] }),
  ], { bounds:rect });
  const boxes = proof.pickBounds([root, group(9,[layer(10)],{ board:true, rect })]);
  assert.deepEqual([...boxes[1]], [96,560,430,644]);
  assert.deepEqual([...boxes[2]], [96,560,430,644]);
  assert.deepEqual([...boxes[9]], rect);
  assert.equal(root.bounds,rect);
});

test('artboard point cycling, conflict messages, search and revision comparisons match the displayed layer IDs', () => {
  const p = parsePs2AeTree(tree), a = p.layers;
  assert.equal(layerAtPoint(a,10,12).id,2);
  assert.equal(layerAtPoint(a,10,12,2).id,4);
  assert.equal(layerAtPoint(a,10,12,4).id,1);
  const withBackdrop = [...a, { ...a[3], id:5, parent:0, depth:0, bounds:rect }];
  assert.equal(layerAtPoint(withBackdrop,10,12,4).id,1);
  assert.equal(layerAtPoint(withBackdrop,10,12,1).id,5);
  assert.equal(layerAtPoint(withBackdrop,10,12,5).id,2);
  assert.deepEqual(trialOffset(139.7,-74.8,false), {x:140,y:-75});
  assert.deepEqual(trialOffset(139.7,-74.8,true), {x:140,y:0});
  assert.deepEqual(trialOffset(139.7,-80000,true), {x:0,y:-30000});
  assert.equal(layerAtPoint(a,210,12),undefined);
  assert.match(ruleProblem(a, [action(1,'protect')], a[1], 'protect'), /上级/);
  assert.match(ruleProblem(a, [action(2,'protect')], a[0], 'composite'), /组内/);
  assert.match(ruleProblem(a, [], a[0], 'composite'), /隐藏/);
  assert.equal(ruleProblem(a, [], a[0], 'composite',false),'');
  assert.deepEqual(filterPs2AeLayers(a,'la BEL','text').map(l => l.id), [2]);
  assert.deepEqual(filterPs2AeLayers(a,'','hidden').map(l => l.id), [3]);
  assert.deepEqual(filterPs2AeLayers(a,'','review').map(l => l.id), [2]);
  const latest = structuredClone(p);
  latest.layers[1].name='Call to action'; latest.layers[1].bounds[0]++;
  latest.layers[2].id = 9;
  const result=comparePs2AeLayers(p,latest);
  assert.equal(result.changed.get(2),'更名、位置或尺寸');
  assert.equal(result.changed.get(9),'新增');
  assert.deepEqual(result.removed.map(item=>item.id),[3]);
});
