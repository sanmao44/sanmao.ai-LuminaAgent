import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import vm from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequireSuite } from './ts-require.mjs';

const suite = createTsRequireSuite();
const load = suite(process.cwd());
const { PS2AE, PS2AE_IMPORT, PS2AE_DISPATCHED_HEADER, parsePs2AeImport } = load('./packages/contracts/ps2ae');
const { PS2AE_PRESETS, PS2AE_PLAN_HEADER } = load('./packages/contracts/ps2ae-motion');
const { BufferedRuntimeObserver } = load('./packages/contracts/observability');
const { createPs2AeApplication } = load('./apps/api/ps2ae-application');
const { readPs2AeScript, afterEffectsProgram } = load('./lib/ps2ae/scripts');
const { parseAeReceipt, uniqueTypeNames } = load('./lib/ps2ae/after-effects');
const { readPhotoshopLayerRecords } = load('./lib/photoshop-layer-records');
const signal = new AbortController().signal;
const stripTarget = s => s.replace(/^\uFEFF?#target[^\n]+/, '');
const source = 'C:\\QA\\海报 #1 50%20_AE.psd';

test('import parameters accept only bounded timing and switches, receipts distinguish incomplete exports and errors', () => {
  assert.deepEqual(parsePs2AeImport(JSON.stringify(PS2AE_IMPORT)), PS2AE_IMPORT);
  assert.equal(parsePs2AeImport(JSON.stringify({ ...PS2AE_IMPORT,typeCopies:undefined })).typeCopies,false);
  assert.equal(parsePs2AeImport(JSON.stringify({ ...PS2AE_IMPORT,typeCopies:true })).typeCopies,true);
  assert.equal(parsePs2AeImport(null), null);
  for (const bad of [
    { fps: 0 }, { fps: 22 }, { duration: 0 }, { duration: 3601 }, { duration: 2.5 }, { duration: '10' },
    { anchors: undefined }, { capture: 'yes' }, { file: source }, { script: 'custom' }, { navigator: 1 },
    { typeCopies: 1 }, { typeCopies: null }, { textNames: ['标题'] },
  ]) assert.equal(parsePs2AeImport(JSON.stringify({ ...PS2AE_IMPORT, ...bad })), null);
  assert.equal(parseAeReceipt('ERROR\tflat').reply.status, 'failed');
  assert.equal(parseAeReceipt('OK\t2\t3\t1\t0\t0').frame, false);
  assert.match(parseAeReceipt('OK\t3\t9\t0\t1\t2\tA2/2').reply.message,/已连接 2\/2/);
  assert.match(parseAeReceipt('OK\t3\t9\t0\t1\t2\t0\t1\t2\tA1/2').reply.message,/原外观/);
  for(const count of ['0/0','-1/2','3/2','1/3','1/2x','0/02']) {
    assert.equal(parseAeReceipt('OK\t3\t9\t0\t1\t2\tA'+count),undefined);
  }
  assert.equal(parseAeReceipt('OK\t5\t5\t0\t0\t2\tA2/2'),undefined);
  const extended = parseAeReceipt('OK\t5\t22\t0\t1\t4\t5\t6\t7');
  assert.equal(extended.frame,true);
  assert.match(extended.reply.message,/5 个路径锚点.*6 个隐藏的 AE 文字副本.*1 个候选文字层未转换/);
  assert.doesNotMatch(parseAeReceipt('OK\t4\t12\t0\t0\t2\t3\t-').reply.message,/文字/);
  for (const raw of ['OK\t2','OK\t1\t2\t0\t1\t0\nextra','ERROR\tcustom','OK\t-2\t3\t0\t0\t0',
    'OK\t5\t90\t0\t0\t0\t0\t65','OK\t1\t2\t0\t0\t1\t2\t0','OK\t1\t3\t0\t0\t1\t0\t4',
    'OK\t1\t3\t0\t0\t1\t0\t-\t1','OK\t1\t3\t0\t0\t1\t0\t3\t2']) {
    assert.equal(parseAeReceipt(raw), undefined);
  }
});

// Minimal structural records, no font contents or channel payloads required.
function typeFile(entries) {
  const size = n => { const b=Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const section = (...data) => {
    const body=Buffer.concat(data);
    return Buffer.concat([size(body.length),body]);
  };
  const items=entries.map(([name,type=true,visible=true])=>{
    const unicode=Buffer.from(name,'utf16le').swap16();
    const extra=section(Buffer.alloc(12),Buffer.from('8BIMluni'),section(size(name.length),unicode),
      ...(type ? [Buffer.from('8BIMTySh'),section(Buffer.from('DO_NOT_SEND_CONTENT'))] : []));
    return Buffer.concat([Buffer.alloc(18),Buffer.from('8BIMnorm'),Buffer.from([255,0,visible?0:2,0]),extra]);
  });
  const head=Buffer.from('3842505300010000000000000003000000010000000100080003','hex');
  const count=Buffer.alloc(2); count.writeUInt16BE(items.length);
  return new Blob([head,Buffer.alloc(8),section(section(count,...items))]);
}

test('only exact unique Photoshop type records qualify, including the original hidden type for a baked headline', async () => {
  const records=typeFile([['市场 50% #🎨'],['Price'],['Price',false],['文字',false],['图层\n1'],['过长'.repeat(70)],['标题 · 字稿',true,false]]);
  const names = async blob => uniqueTypeNames(await readPhotoshopLayerRecords(blob, 'PSD'));
  assert.deepEqual(await names(records),['标题 · 字稿','市场 50% #🎨']);
  assert.equal((await names(typeFile(Array.from({length:70},(_,i)=>['T '+i])))).length,64);
  assert.deepEqual(await names(typeFile(Array.from({length:1025},(_,i)=>['T '+i]))),[]);
});

function testHost({ writable = true, compatible = true, animated = false, rejectPosition = false } = {}) {
  const events = [], files = new Map();
  class File {
    constructor(path) { this.path = decodeURIComponent(path); this.name = this.path.split('/').pop(); this.exists = true; }
    open() { return true; }
    write(s) { files.set(this.name,s.trim()); }
    close() {}
  }
  class ImportOptions {
    constructor(file) { this.file = file; }
    canImportAs(kind) { return compatible && kind === 'cropped'; }
  }
  class CompItem {
    constructor(id) {
      this.id = id; this.name = '合成 ' + id; this.layers = []; this.width = 1280; this.height = 800;
      this.frameRate = 24; this.duration = 5; this.time = 0;
    }
    get frameDuration() { return 1 / this.frameRate; }
    get numLayers() { return this.layers.length; }
    layer(i) { return this.layers[i-1]; }
    openInViewer() { events.push('viewer'); }
    saveFrameToPng(t,file) { events.push('frame ' + t + ' ' + file.name); }
  }
  function add(comp, id, name, x, y, src, enabled = true) {
    const props = {};
    for (const [key, value] of Object.entries({ 'ADBE Anchor Point': src ? [640,400] : [0,0],
      'ADBE Position': [x,y], 'ADBE Scale': [100,100], 'ADBE Rotate Z': 0 })) {
      props[key] = { value, valueAtTime() { return this.value; }, setValue(v) {
        if (rejectPosition && key === 'ADBE Position') throw Error('separated');
        this.value = v;
      }, isTimeVarying: !!src && animated };
    }
    const layer = { id, name, source: src || {}, enabled, inPoint:0, outPoint:5, startTime:0, stretch:100, label:1,
      width:src ? 1280 : 100, height:src ? 800 : 50, locked:false, containingComp:comp, props,
      property() { return { property(key) { return props[key]; } }; } };
    comp.layers.push(layer);
    return layer;
  }
  const old = new CompItem(1), root = new CompItem(2), component = new CompItem(3);
  add(old, 10, '原项目', 0, 0);
  add(component, 11, '文案', 30, 40);
  add(component, 12, '备用', 750, 330, null, false);
  const button = add(root,13,'按钮',640,400,component);
  add(root,14,'旧素材',640,400,old);
  const locked = add(root,15,'背景',0,0);
  locked.locked = true;
  const project = { numItems:1, item() { return old; }, importFile(opt) {
    events.push(opt.importAs, opt.file.path);
    return root;
  }};
  const app = { project, preferences:{ getPrefAsLong: () => Number(writable) },
    beginUndoGroup() { events.push('begin'); }, endUndoGroup() { events.push('end'); } };
  const env = { app, CompItem, File, ImportOptions, ImportAsType:{ COMP_CROPPED_LAYERS:'cropped' },
    TextLayer: class {}, alert: message => events.push('alert '+message) };
  return { env, events, button, root, old, component, locked, files };
}

async function run(options = {}, overrides = {}) {
  const host = testHost(options);
  const script = await afterEffectsProgram({ file:source, root:'C:\\QA', settings:{ ...PS2AE_IMPORT, navigator:false, ...overrides } });
  vm.runInNewContext(stripTarget(script),host.env);
  return host;
}

test('the default handoff opens the composition without rendering a browser preview', async () => {
  const { events, files } = await run();
  assert.ok(events.includes('viewer'));
  assert.ok(!events.some(event => event.startsWith('frame ')));
  const receipt = parseAeReceipt(files.get('result.txt'));
  assert.equal(receipt.frame, false);
  assert.equal(receipt.reply.status, 'imported');
});

test('Send to AE keeps the interactive application open even when launched in exit-after-script mode', async () => {
  const script = await afterEffectsProgram({ file:source, root:'C:\\QA', settings:PS2AE_IMPORT });
  for (const mode of ['startup', 'existing', 'flat']) {
    const { env, events, files } = testHost({ compatible:mode !== 'flat' });
    const { app } = env;
    const project = app.project;
    app.exitAfterLaunchAndEval = true;
    const unsafe = [];
    for (const key of ['quit', 'open', 'beginSuppressDialogs']) app[key] = () => unsafe.push(key);
    for (const key of ['close', 'save', 'saveWithDialog']) project[key] = () => unsafe.push(key);
    if (mode === 'startup') app.project = null;
    app.newProject = () => {
      if (app.project) unsafe.push('replace');
      return app.project = project;
    };
    vm.runInNewContext(stripTarget(script), env);
    assert.equal(app.exitAfterLaunchAndEval, false, mode);
    assert.equal(app.project, project);
    assert.deepEqual(unsafe, []);
    assert.equal(events.includes('viewer'), mode !== 'flat');
    assert.equal(parseAeReceipt(files.get('result.txt')).reply.status, mode === 'flat' ? 'failed' : 'imported');
  }
});

test('an empty AE starting up finishes its launch before importing once, while a working project imports immediately', async () => {
  const script = stripTarget(await afterEffectsProgram({ file:source, root:'C:\\QA', settings:{ ...PS2AE_IMPORT, navigator:false } }));
  for (const mode of ['empty', 'no project', 'working', 'saved', 'modified', 'scheduler unavailable']) {
    const { env, events, files } = testHost();
    const { app } = env;
    const project = app.project;
    if (mode !== 'working') project.numItems = 0;
    if (mode === 'saved') project.file = {};
    if (mode === 'modified') project.dirty = true;
    if (mode === 'no project') app.project = null;
    const tasks = [];
    env.$ = { global:{} };
    app.exitAfterLaunchAndEval = true;
    app.scheduleTask = (code, delay, repeat) => {
      if (mode === 'scheduler unavailable') throw Error('unavailable');
      tasks.push({code,delay,repeat});
    };
    vm.runInNewContext(script, env);
    assert.equal(app.exitAfterLaunchAndEval,false);
    if (mode === 'empty' || mode === 'no project') {
      assert.deepEqual(events,[]);
      assert.equal(files.size,0);
      assert.equal(tasks.length,1);
      assert.equal(tasks[0].repeat,false);
      assert.ok(tasks[0].delay > 0);
      app.project = project;
      vm.runInNewContext(tasks[0].code, env);
    } else assert.equal(tasks.length,0);
    assert.deepEqual(Object.keys(env.$.global),[]);
    assert.equal(events.filter(e => e === 'cropped').length,1);
    assert.equal(parseAeReceipt(files.get('result.txt')).reply.status,'imported');
  }
});

test('the bundled AE script imports cropped layers, protects existing comps and centers only visible art with exact compensation', async () => {
  const { root, old, component, locked, files, events, button } = await run({}, { capture:true });
  assert.deepEqual(events, ['begin','cropped',source.replaceAll('\\','/'),'viewer','end','frame 0 frame.png']);
  assert.equal(old.frameRate,24);
  assert.equal(old.duration,5);
  assert.equal(old.layer(1).outPoint,5);
  assert.equal(old.layer(1).label,1);
  assert.equal(root.duration,10);
  assert.equal(component.frameRate,25);
  assert.equal(component.workAreaDuration,10);
  assert.equal(component.layer(1).outPoint,10);
  assert.equal(component.layer(1).label,11);
  assert.equal(component.layer(2).enabled,false);
  assert.equal(component.layer(2).label,0);
  assert.equal(locked.locked,true);
  assert.equal(locked.label,14);
  assert.deepEqual([...button.props['ADBE Anchor Point'].value], [80,65]);
  assert.deepEqual([...button.props['ADBE Position'].value], [80,65]);
  const receipt=parseAeReceipt(files.get('result.txt'));
  assert.equal(receipt.frame,true);
  assert.equal(receipt.reply.status,'imported');
  assert.match(receipt.reply.message,/2 个合成、5 层.*1 个组合锚点/);
});

test('the importer establishes mattes only in a newly imported verified PSD and reports old-host fallback', async () => {
  for (const supported of [true,false]) {
    const { env,component,old,files,root }=testHost();
    env.TrackMatteType={ALPHA:'alpha'};
    const makeLayers=comp=>{
      const example=comp.layers[0];
      comp.layers=['蒙版 · Alpha [PS2AE 42]','原图 [PS2AE 42]','外观 [PS2AE 42]'].map((name,i)=>({
        ...example,name,source:{file:{name:'Card.psd',fsName:source,exists:true}},enabled:i===2,
        containingComp:comp, id:comp.id*100+i,
        ...(i===1&&supported?{
          setTrackMatte(l,t){this.trackMatteLayer=l;this.trackMatteType=t;this.hasTrackMatte=true;l.isTrackMatte=true;},
          removeTrackMatte(){this.hasTrackMatte=false;},
        }:{}),
      }));
    };
    makeLayers(component);makeLayers(old);
    env.File=class extends env.File {get fsName(){return source;}};
    const script=await afterEffectsProgram({file:source,root:'C:/QA',settings:{...PS2AE_IMPORT,navigator:false}});
    vm.runInNewContext(stripTarget(script),env);
    assert.deepEqual(component.layers.map(l=>l.enabled),[false,supported,!supported]);
    assert.equal(!!component.layer(2).hasTrackMatte,supported);
    assert.deepEqual(old.layers.map(l=>l.enabled),[false,false,true]);
    assert.equal(!!old.layer(2).hasTrackMatte,false);
    assert.equal(root.layer(1).source,component);
    const report=files.get('result.txt');
    assert.ok(report.endsWith(supported?'A1/1':'A0/1'));
    assert.match(parseAeReceipt(report).reply.message, supported ? /已连接 1\/1/ : /未连接/);
  }
});

test('AE text search finds footage by caption names without matching unrelated textures or modifying layers', async () => {
  const { env, component } = testHost();
  const { index, filter } = vm.runInNewContext(stripTarget(await readPs2AeScript('navigator')), {
    TextLayer:env.TextLayer, CompItem:env.CompItem,
  });
  const label = component.layer(1);
  for (const name of ['文案','Headline','#02 Label · DISCOVER','Subtitle','title_02','主标题']) {
    label.name = name;
    assert.equal(filter(index(component).items,'',2,false).length,1);
  }
  for (const name of ['Texture 02','#03 Column 24','#02 Meter tick × 30','蒙版 · Alpha [PS2AE 130]',
    '原图 [PS2AE 130]','外观 [PS2AE 130]','Grid','Textured','Data point']) {
    label.name = name;
    assert.equal(filter(index(component).items,'',2,false).length,0,name);
  }
  assert.equal(label.label,1);
});

test('PSD names are data, unknown commands and duplicate matches never convert another layer', async () => {
  const special='50% #"$&\u2028");app.runUnexpected();//\n中文';
  const host=testHost(), first=host.component.layer(1), other=host.component.layer(2);
  first.name=special; first.source.file={name:'art.psd'};
  other.name='Repeated'; other.source.file={name:'art.psd'};
  const extra=host.root.layer(2);
  extra.name=other.name; extra.source={file:{name:'art.psd'}};
  const program=await afterEffectsProgram({file:source,root:'C:\\QA',settings:{
    ...PS2AE_IMPORT,navigator:false,typeCopies:true },textNames:[special,other.name]});
  host.env.app.runUnexpected=()=>host.events.push('unexpected');
  host.env.app.findMenuCommandId=()=>0;
  vm.runInNewContext(stripTarget(program),host.env);
  assert.equal(first.name,special);
  assert.equal(first.comment,'PS2AE PSD type');
  assert.equal(other.comment,undefined);
  assert.equal(extra.comment,undefined);
  assert.ok(!host.events.includes('unexpected'));
  const receipt = parseAeReceipt(host.files.get('result.txt'));
  assert.match(receipt.reply.message,/未生成文字副本.*2 个候选文字层未转换/);
});

test('AE can operate without permission to write, skips animated pivots and restores a pivot after a rejected position change', async () => {
  const silent = await run({ writable:false },{ fps:30,duration:8,labels:false,anchors:false,capture:true });
  assert.equal(silent.files.size,0);
  assert.equal(silent.root.duration,8);
  assert.equal(silent.locked.label,1);
  assert.ok(silent.events.includes('viewer'));
  assert.ok(!silent.events.some(s=>s.startsWith('frame')));
  for (const host of [silent, await run({ animated:true }), await run({ rejectPosition:true })]) {
    assert.deepEqual([...host.button.props['ADBE Anchor Point'].value],[640,400]);
    assert.deepEqual([...host.button.props['ADBE Position'].value],[640,400]);
  }
  const flat=await run({ compatible:false });
  assert.deepEqual(flat.events,[]);
  assert.equal(flat.files.get('result.txt'),'ERROR\tflat');
  const manual=await readPs2AeScript('importer');
  const cancelled=testHost();
  cancelled.env.app.exitAfterLaunchAndEval=true;
  cancelled.env.Window=class {
    add() { return this; }
    show() { return 0; }
  };
  vm.runInNewContext(stripTarget(manual),cancelled.env);
  assert.deepEqual(cancelled.events,[]);
  assert.equal(cancelled.env.app.exitAfterLaunchAndEval,true);
});

test('AE dispatch requires a signed local file, rejects network paths and never starts an executable for invalid results', async () => {
  for (const file of [null,'\\\\network\\share\\x_AE.psd','file:///tmp/x_AE.psd']) {
    let calls=0;
    const { createAeSender }=suite(process.cwd(),{
      './outputs': { verifiedTicketFile:async () => file },
      'node:child_process': { execFile:() => { calls++; },spawn:() => { calls++; } },
    })('./lib/ps2ae/after-effects');
    const result=await createAeSender()('invalid',PS2AE_IMPORT,signal,()=>assert.fail('not dispatched'));
    assert.equal(result.status,'missing');
    assert.equal(calls,0);
  }
});

test('a slow AE startup can acknowledge the import after 53 seconds without sending it twice', async () => {
  const exe = 'C:\\Adobe\\Support Files\\AfterFX.exe';
  const receipt = 'OK\t8\t35\t0\t0\t5\n';
  for (const mode of ['startup','forwarded','no receipt','cancelled']) {
    let elapsed = 0, launches = 0;
    const controller = new AbortController();
    const { createAeSender } = suite(process.cwd(), {
      './outputs': { verifiedTicketFile:async () => source },
      './scripts': { afterEffectsProgram },
      'node:fs/promises': {
        readdir:async () => [], mkdtemp:async () => 'C:\\QA', writeFile:async () => {}, rm:async () => {},
        lstat:async file => file === exe || (mode === 'startup' && elapsed >= 53_000)
          ? { isFile:() => true, size:receipt.length } : null,
        readFile:async () => receipt,
      },
      'node:child_process': {
        execFile(_bin,_args,_options,done) { done(null, { stdout:exe }); },
        spawn() {
          launches++;
          const child = Object.assign(new EventEmitter(), {
            exitCode:mode === 'forwarded' ? 0 : null, signalCode:null, unref() {},
          });
          queueMicrotask(() => child.emit('spawn'));
          return child;
        },
      },
      'node:timers/promises': { setTimeout:async ms => {
        elapsed += ms;
        if (mode === 'cancelled' && elapsed >= 30_000) controller.abort();
      } },
    })('./lib/ps2ae/after-effects');
    const result = await createAeSender()('local',{...PS2AE_IMPORT,labels:false,navigator:false},controller.signal);
    assert.equal(launches,1);
    assert.equal(result.status,mode === 'startup' ? 'imported' : 'sent',mode);
    assert.equal(elapsed,{'startup':53_000,'forwarded':25_000,'no receipt':90_000,'cancelled':30_000}[mode]);
  }
});

test('local browser requests are bounded, imports are authorized and tool events contain neither designs nor their credentials', async () => {
  const observer = new BufferedRuntimeObserver(), calls = [];
  let deny='';
  const app=createPs2AeApplication({
    desktop:true, available:async()=>true, script:readPs2AeScript,
    launch:async (_signal, _batch, plan) => {
      calls.push(plan);
      return {status:'inspected',message:'预检完成',preview:{name:'secret-artwork.psd',image:'data:image/webp;base64,private'}};
    },
    send:async (ticket,settings) => {
      calls.push([ticket,settings]);
      return {status:'imported',message:'完成',aeFrame:'data:image/webp;base64,private'};
    },
  },id=>id===deny,()=>observer);
  const {GET,POST}=suite(process.cwd(),{
    '@/apps/api/ps2ae-composition':{ps2AeApplication:app},
    '@/lib/auth':{isTrustedAppRequest:r=>r.headers.get('sec-fetch-site')==='same-origin',isLoopbackRequest:r=>new URL(r.url).hostname==='localhost'},
    '@/apps/api/agent-project-access-transport':{browserBinding:r=>r.headers.has('origin')?{}:null},
  })('./app/api/ps2ae/route');
  const base = { origin:'http://localhost','sec-fetch-site':'same-origin' };
  const send = { 'X-Sanmao-PS2AE':'send', 'X-Sanmao-PS2AE-Result':'private-ticket','X-Sanmao-PS2AE-Import':JSON.stringify(PS2AE_IMPORT) };
  const post = (headers,body,host='localhost')=>POST(new Request('http://'+host+PS2AE.api,{method:'POST',headers:{...base,...headers},body}));
  const download=await GET(new Request('http://localhost'+PS2AE.api+'?asset=importer',{headers:base}));
  assert.equal(download.status,200);
  assert.match(download.headers.get('content-disposition'),/PS2AE-Import\.jsx/);
  assert.equal((await post(send,undefined,'lan')).status,403);
  assert.equal((await post(send,'script')).status,400);
  assert.equal((await post({...send,[PS2AE_PLAN_HEADER]:'{}'})).status,400);
  assert.equal((await post({...send,'X-Sanmao-PS2AE-Files':'[]'})).status,400);
  assert.equal((await post({...send,'X-Sanmao-PS2AE-Import':'{}'})).status,400);
  for (const name of [PS2AE.launch, PS2AE.send]) {
    deny='native:'+name;
    assert.equal((await post(send)).status,403);
  }
  deny='';
  assert.deepEqual(calls,[]);
  const inspect={ settings:PS2AE_PRESETS.motion,inspect:true,current:true };
  const read={ 'X-Sanmao-PS2AE':'launch', [PS2AE_PLAN_HEADER]:JSON.stringify(inspect) };
  assert.equal((await (await post(read)).json()).status,'inspected');
  assert.equal((await (await post(send)).json()).status,'imported');
  assert.deepEqual(calls,[inspect,['private-ticket',PS2AE_IMPORT]]);
  assert.doesNotMatch(JSON.stringify(observer.snapshot()),/private|secret-artwork|data:image/);
});

test('import transport reports the actual dispatch before the final JSON and never marks a rejected request as sent', async () => {
  const observer = new BufferedRuntimeObserver();
  let calls = 0;
  const receipt = Promise.withResolvers();
  const app = createPs2AeApplication({
    desktop: true,
    send: async (_ticket, _settings, _signal, onDispatched) => {
      if (++calls === 1) return { status: 'missing', message: '已移动' };
      onDispatched();
      return receipt.promise;
    },
  }, () => false, () => observer);
  const { POST } = suite(process.cwd(), {
    '@/apps/api/ps2ae-composition': { ps2AeApplication: app },
    '@/lib/auth': { isTrustedAppRequest: () => true, isLoopbackRequest: () => true },
    '@/apps/api/agent-project-access-transport': { browserBinding: () => ({}) },
  })('./app/api/ps2ae/route');
  const post = () => POST(new Request('http://localhost' + PS2AE.api, { method: 'POST', headers: {
    'X-Sanmao-PS2AE': 'send', 'X-Sanmao-PS2AE-Import': JSON.stringify(PS2AE_IMPORT),
    'X-Sanmao-PS2AE-Result': 'local-test', [PS2AE_DISPATCHED_HEADER]: '1',
  }}));
  const missing = await post();
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get(PS2AE_DISPATCHED_HEADER), null);
  const waiting = await post();
  try {
    assert.equal(waiting.headers.get(PS2AE_DISPATCHED_HEADER), '1');
    assert.match(waiting.headers.get('content-type'), /application\/json/);
    const body = waiting.body.getReader();
    assert.equal(new TextDecoder().decode((await body.read()).value), ' ');
    const result = { status: 'sent', message: '请查看 AE' };
    receipt.resolve(result);
    assert.deepEqual(JSON.parse(new TextDecoder().decode((await body.read()).value)), result);
    assert.equal((await body.read()).done, true);
    assert.equal(calls, 2);
  } finally {
    receipt.resolve({status:'sent', message:'未收到回执'});
  }
});

test('returning to an AE delivery distinguishes confirmed, unconfirmed and new imports per result', () => {
  const Import = load('./components/ps2ae/Ps2AeImport').default;
  const history = new Map(['sent', 'imported'].map(status =>
    [status, {settings:{...PS2AE_IMPORT, fps:30}, reply:{status, message:'已发送请求'}}]));
  const render = ticket => renderToStaticMarkup(createElement(Import, {ticket,history}));
  assert.match(render('sent'), /导入结果待确认.*30 fps.*再次导入/);
  assert.doesNotMatch(render('sent'), /AE 已导入|发送到 AE/);
  assert.match(render('imported'), /AE 已导入.*再次导入/);
  assert.doesNotMatch(render('imported'), /发送到 AE|待确认/);
  assert.match(render('new'), /发送到 AE.*25 fps/);
});

test('the fidelity preflight points to eligible masks without enabling a split or showing a stale estimate', () => {
  const layer = { id:10, name:'Glow', parent:0, kind:1, action:'bake', canSplitMask:true, bounds:[10,20,90,80] };
  const preview = { width:1280, height:720, total:1, name:'Panel.psd', revision:'r-1', layers:[layer] };
  const model = { files:[], proof:{current:true,preview}, rules:[], tab:'settings', settings:PS2AE_PRESETS.fidelity,
    filter:{type:'all',query:''}, pending:'', pick:assert.fail };
  const Workbench = suite(process.cwd(), {
    './usePs2AeStudio': { usePs2AeStudio:()=>model },
    './Ps2AeFiles': { usePs2AeAvailability:()=>({canLaunch:true}) },
  })('./components/ps2ae/Ps2AeWorkbench').default;
  const html=()=>renderToStaticMarkup(createElement(Workbench));
  assert.match(html(),/预计合并外观 1 处.*查看可拆蒙版 · 1/);
  assert.equal(model.rules.length,0);
  model.stale=true;
  assert.match(html(),/刷新分层预览/);
  assert.doesNotMatch(html(),/查看可拆蒙版|预计合并外观/);
  model.stale=false;
  layer.canSplitMask=false;
  assert.doesNotMatch(html(),/查看可拆蒙版/);
  layer.canSplitMask=true;
  model.settings=PS2AE_PRESETS.detail;
  assert.doesNotMatch(html(),/查看可拆蒙版/);
});

test('the result surface offers import only on verified optimized or cleaned rows, preserving manual fallback', () => {
  const Result=load('./components/ps2ae/Ps2AeResult').default;
  const outputs=['optimized','cleanup','backup','failed'].map((status,i)=>({ status,detail:'ok',ticket:'hidden-ticket-'+i,path:source }));
  outputs.push({status:'optimized',detail:'ok',path:source});
  const html=renderToStaticMarkup(createElement(Result, { reply:{status:'partial',message:'结果',outputs} }));
  assert.equal(html.match(/发送到 AE/g)?.length,2);
  assert.doesNotMatch(html.replace(/href="[^"]*"/g,''),/hidden-ticket/);
  const page=renderToStaticMarkup(createElement(load('./components/ps2ae/Ps2AeWorkbench').default));
  assert.match(page,/PS2AE-Import\.jsx/);
  assert.match(page,/动画制作.*精细分层.*画面保真/);
});
