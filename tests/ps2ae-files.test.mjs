import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { PS2AE, parsePs2AeManifest, PS2AE_LIMIT } = load('./packages/contracts/ps2ae');
const { createDesignSources, designBatchProblem, splitDesignFiles, sendDesigns } = load('./lib/ps2ae/client');
const { photoshopProgram } = load('./lib/ps2ae/scripts');
const { createPs2AeApplication } = load('./apps/api/ps2ae-application');
const { BufferedRuntimeObserver } = load('./packages/contracts/observability');
const signal = new AbortController().signal;
const psd = Buffer.concat([Buffer.from('8BPS\0\x01'), Buffer.alloc(37, 42)]);
const psb = Buffer.concat([Buffer.from('8BPS\0\x02'), Buffer.alloc(30, 99)]);
const files = [new File([psd], 'v1首页.psd'), new File([psb], '大稿.PSB', { type: 'image/vnd.adobe.photoshop' }), new File([psd], 'v1首页.psd')];
const encode = list => encodeURIComponent(JSON.stringify(list));
const info = files.map(({name, size}) => ({name, size}));
const bytes = Buffer.concat([psd, psb, psd]);

async function temp(t) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'ps2ae-files-test-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  return { base, ...createTsRequire(process.cwd(), { 'node:os': { tmpdir: () => base } })('./lib/ps2ae/local-files') };
}

test('PS2AE leaves mixed drops intact unless the tool has been explicitly invoked', () => {
  const doc = new File(['notes'], 'notes.md'), png = new File(['img'], 'ref.png', { type: 'image/png' });
  const input = [files[0], png, files[1], doc, files[2]];
  assert.deepEqual(splitDesignFiles(input), { designs: [], other: input });
  const dropped = splitDesignFiles(input, true);
  assert.deepEqual(dropped.designs, files);
  assert.deepEqual(dropped.other, [png, doc]);
  assert.equal(splitDesignFiles([new File([psd], 'v1首页.psd.txt')], true).designs.length, 0);
});

test('PS2AE can reuse only still-attached originals in the same live composer, not names or restored drafts', () => {
  const sources = createDesignSources();
  const other = new File(['chat'], '备注.txt');
  const inputs = [files[0], other, files[1], files[2]];
  const drafts = inputs.map(({ name }, i) => ({ id: `draft-${i}`, name, content: '只读摘要', mimeType: 'text/plain' }));
  const before = JSON.stringify(drafts);
  sources.remember(drafts, inputs);
  assert.equal(JSON.stringify(drafts), before);
  assert.deepEqual(sources.resolve(drafts), files);
  assert.equal(sources.resolve(drafts.slice(1))[1], files[2]);
  assert.deepEqual(sources.resolve([]), []);
  assert.deepEqual(sources.resolve(JSON.parse(before)), []);
  assert.deepEqual(createDesignSources().resolve(drafts), []);
  assert.deepEqual(sources.resolve([drafts[1], drafts[2]]), [files[1]]);
  const reply = { status: 'completed', outputs: [{ status: 'optimized' }] };
  assert.deepEqual(sources.consumed(drafts, [files[2]], reply), [drafts[3]]);
  assert.deepEqual(sources.consumed(drafts, [], reply), []);
  assert.deepEqual(sources.consumed(JSON.parse(before), [files[2]], reply), []);
  assert.equal(sources.consumed(drafts, files, reply), null);
  for (const status of ['failed', 'partial', 'cancelled', 'busy']) {
    assert.equal(sources.consumed(drafts, [files[0]], { ...reply, status }), null);
  }
});

test('PS2AE batch validation catches invalid input before transfer and permits correction', () => {
  assert.equal(designBatchProblem([]), '');
  assert.equal(designBatchProblem(files), '');
  assert.match(designBatchProblem(Array(17).fill(files[0])), /16/);
  assert.match(designBatchProblem([{ name: '超大.psb', size: PS2AE_LIMIT.bytes + 1 }]), /8 GB/);
  assert.match(designBatchProblem([new File([], '空.psd')]), /空.psd/);
  assert.match(designBatchProblem([new File([psd], '错后缀.png')]), /扩展名/);
});

test('PS2AE surfaces a consistent menu action and a direct manual fallback with no desktop launch', () => {
  const Menu = load('./components/ps2ae/Ps2AeMenuItem').default;
  const Result = load('./components/ps2ae/Ps2AeResult').default;
  const workbench = load('./components/ps2ae/Ps2AeWorkbench').default;
  const main = renderToStaticMarkup(createElement(Menu, { count: 2 }));
  const canvas = renderToStaticMarkup(createElement(Menu, { count: 2, onOpen: assert.fail }));
  for (const markup of [main, canvas]) {
    assert.match(markup, /ps图层整理/);
    assert.match(markup, /已附 2 份/);
  }
  assert.doesNotMatch(main, /target="_blank"/);
  assert.match(canvas, /role="menuitem"/);
  const manual = renderToStaticMarkup(createElement(Result, { reply: {status: 'unavailable', message: '无法直连'}, dismiss() {} }));
  assert.match(manual, /download="PS2AE.jsx"/);
  assert.match(manual, /文件 → 脚本 → 浏览/);
  assert.doesNotMatch(manual, /保存清单|定位文件/);
  const starting = renderToStaticMarkup(createElement(Result, { reply:{status:'starting',message:'已找到并启动 Photoshop'},dismiss() {} }));
  assert.match(starting,/已找到并启动 Photoshop/);
  assert.match(starting,/download="PS2AE\.jsx"/);
  const page = renderToStaticMarkup(createElement(workbench));
  assert.match(page, /不覆盖原稿/);
  assert.match(page, /重名自动编号/);
  assert.match(page, /PS2AE-Navigator.jsx/);
});

test('PS2AE local manifest is bounded and rejects paths, devices, commands and invalid lengths', () => {
  assert.deepEqual(parsePs2AeManifest(encode(info)), info);
  for (const name of ['../x.psd', 'c:\\file.psd', 'x.psd:script.psd', 'CON.psd', 'lpt1.a.psd', 'a.psd.exe', 'x\n.psd']) {
    assert.equal(parsePs2AeManifest(encode([{name,size:60}])), null);
  }
  for (const list of [[], Array(17).fill(info[0]), [{ ...info[0], script: 'x' }], ...[1, -1, 1.2, PS2AE_LIMIT.bytes+1, '33'].map(size => [{ ...info[0], size }])]) {
    assert.equal(parsePs2AeManifest(encode(list)), null);
  }
});

test('PS2AE stages fragmented batches without buffered payloads or collisions, and cleans failed copies', async t => {
  const { base, stageDesigns } = await temp(t);
  const stream = data => new ReadableStream({start(c) {
    for (const chunk of [data.subarray(0,2), data.subarray(2,psd.length+1), data.subarray(psd.length+1)]) c.enqueue(chunk);
    c.close();
  }});
  const staged = await stageDesigns({ files: info, body: stream(bytes) }, signal);
  assert.equal(new Set(staged.folders).size, 3);
  const copies = await Promise.all(staged.folders.map((dir,i) => readFile(path.join(dir, files[i].name))));
  assert.deepEqual(copies,[psd,psb,psd]);
  await staged.release();
  assert.deepEqual(await readdir(base),[]);
  for (const data of [bytes.subarray(0,-1), Buffer.concat([bytes,psd]), Buffer.concat([psd,psd,psd]), Buffer.alloc(bytes.length)]) {
    await assert.rejects(stageDesigns({files:info,body:stream(data)}, signal));
    assert.deepEqual(await readdir(base),[]);
  }
  const stop = new AbortController();
  const wait = stageDesigns({files:info, body:new ReadableStream({pull(c) { c.enqueue(psd.subarray(0,3)); stop.abort(); }})}, stop.signal);
  await assert.rejects(wait);
  assert.deepEqual(await readdir(base),[]);
});

test('PS2AE confirmed local browser sends only direct binary designs, never to a remote host or model', async t => {
  const { base, stageDesigns } = await temp(t);
  const observer = new BufferedRuntimeObserver();
  let calls = 0;
  const port = { desktop:true, available:async () => true, launch: async (abort,batch) => {
    const staged = await stageDesigns(batch,abort);
    try {
      assert.deepEqual(batch.files, info);
      assert.deepEqual(await readFile(path.join(staged.folders[1], files[1].name)),psb);
      calls++;
      return [{status:'optimized',path:'D:/v1首页_AE.psd',ticket:'test',detail:'ok'}];
    } finally { await staged.release(); }
  }};
  const application = createPs2AeApplication(port, () => false, () => observer);
  const { POST } = createTsRequire(process.cwd(), {
    '@/apps/api/ps2ae-composition': { ps2AeApplication: application },
    '@/lib/auth': { isTrustedAppRequest: () => true, isLoopbackRequest: r => new URL(r.url).hostname === 'localhost' },
    '@/apps/api/agent-project-access-transport': { browserBinding: r => r.headers.get('origin') === 'http://localhost' ? {} : null },
  })('./app/api/ps2ae/route');
  const prior = globalThis.window;
  globalThis.window = { location: { hostname:'lan.local' } };
  t.after(() => { if (prior === undefined) delete globalThis.window; else globalThis.window = prior; });
  const network = t.mock.method(globalThis,'fetch',async (url, init) => {
    assert.equal(url,PS2AE.api);
    assert.equal(init.redirect,'error');
    assert.equal(init.mode,'same-origin');
    assert.equal(init.body.size,bytes.length);
    const headers = { ...init.headers, 'content-length': String(init.body.size), origin:'http://localhost' };
    return POST(new Request('http://localhost'+url,{...init,headers}));
  });
  assert.equal((await sendDesigns(files,signal)).status,'blocked');
  globalThis.window.location.hostname = 'localhost';
  assert.equal((await sendDesigns([new File([psb],'bad.psd')],signal)).status,'invalid');
  assert.equal((await sendDesigns([new File([],'empty.psd')],signal)).status,'invalid');
  assert.equal(network.mock.callCount(),0);
  const result = await sendDesigns(files,signal);
  assert.equal(result.status,'completed');
  assert.equal(result.outputs[0].path,'D:/v1首页_AE.psd');
  assert.equal(calls,1);
  assert.deepEqual(await readdir(base),[]);
  assert.doesNotMatch(JSON.stringify(observer.snapshot()), /v1首页|大稿/);
  const request = (host, extra) => new Request('http://'+host+PS2AE.api, {method:'POST', body:bytes, headers:{
    'X-Sanmao-PS2AE':'local-files','X-Sanmao-PS2AE-Files':encode(info),'Content-Length': String(bytes.length),
    'Content-Type':'application/octet-stream', origin:'http://localhost',...extra,
  }});
  assert.equal((await POST(request('lan'))).status,403);
  assert.equal((await POST(request('localhost',{origin:'http://other'}))).status,403);
  for (const update of [{'Content-Length':'2'},{'Content-Type':'text/plain'},{'X-Sanmao-PS2AE-Files':encode([{name:'../x.psd',size:bytes.length}])}]) {
    assert.equal((await POST(request('localhost',update))).status,400);
  }
  assert.equal(calls,1);
});

test('PS2AE dropped file script asks only for an output folder; cancelling never opens an input', async () => {
  const program = await photoshopProgram(['C:\\temp\\safe\\0']);
  const prompts = [];
  const env = { app: { documents:[{}] }, DialogModes:{NO:0}, stringIDToTypeID:key=>key, Folder:{ selectDialog: text => {prompts.push(text); return null;} }, alert:assert.fail };
  vm.runInNewContext(program,env);
  assert.equal(prompts.length,1);
  assert.match(prompts[0],/保存文件夹/);
});

test('PS2AE verifies individual output paths, distinguishes degraded copies and reports missing results', async t => {
  const {base} = await temp(t);
  const {verifyPs2AeOutputs, downloadPs2AeOutput} = createTsRequire(process.cwd(), {
    '@/lib/data-paths': { resolveLocalDataDir: () => base },
  })('./lib/ps2ae/outputs');
  const original = path.join(base, '原稿.psd');
  const file = path.join(base, 'v1 首页 & #5_AE_2.psd');
  const missing = path.join(base,'消失_AE.psd');
  const empty = path.join(base,'空_AE.psd');
  await writeFile(file,psd); await writeFile(original,psd); await writeFile(empty,Buffer.alloc(0));
  const line = (mode, name) => `${mode}\t${encodeURIComponent(name)}\t${encodeURIComponent('校验通过\n报告')}`;
  const rows = await verifyPs2AeOutputs([line('optimized',file),line('cleanup',file),line('backup',file),line('optimized',missing),line('optimized',original),line('optimized',empty),'failed\t\tBad','invalid'].join('\n'));
  assert.deepEqual(rows.map(row => row.status), ['optimized','cleanup','backup','failed','failed','failed','failed','failed']);
  assert.ok(rows.slice(3,6).every(r => !r.ticket && r.path));
  assert.ok(rows.slice(6).every(r => !r.ticket && !r.path));
  assert.equal(rows[0].path,file);
  assert.equal(rows[0].detail,'校验通过\n报告');
  const missingHtml = renderToStaticMarkup(createElement(load('./components/ps2ae/Ps2AeResult').default, {
    reply:{status:'failed',message:'未能核实',outputs:[rows[3]]},dismiss(){},
  }));
  assert.match(missingHtml,/消失_AE\.psd/);
  assert.match(missingHtml,/复制路径/);
  const delayed = path.join(base,'稍后出现_AE.psd');
  const delayedWrite = new Promise((resolve,reject) => setTimeout(() => writeFile(delayed,psd).then(resolve,reject),300));
  const [delayedRow] = await verifyPs2AeOutputs(line('optimized',delayed));
  await delayedWrite;
  assert.equal(delayedRow.status,'optimized');
  assert.equal(delayedRow.path,delayed);
  const delayedPartial = path.join(base,'稍后写完_AE.psd');
  await writeFile(delayedPartial,Buffer.alloc(1));
  const partialWrite = new Promise((resolve,reject) => setTimeout(() => writeFile(delayedPartial,psd).then(resolve,reject),300));
  const [partialRow] = await verifyPs2AeOutputs(line('optimized',delayedPartial));
  await partialWrite;
  assert.equal(partialRow.status,'optimized');
  assert.equal(partialRow.path,delayedPartial);
  const download = await downloadPs2AeOutput(rows[0].ticket);
  assert.equal(download.name,path.basename(file));
  assert.equal(download.size,psd.length);
  assert.deepEqual(Buffer.from(await new Response(download.body).arrayBuffer()),psd);
  assert.equal(await downloadPs2AeOutput(file),null);
  assert.equal(await downloadPs2AeOutput('altered.' + rows[0].ticket.split('.')[1]),null);
  const inaccessibleTickets = createTsRequire(process.cwd(), {
    '@/lib/data-paths': { resolveLocalDataDir: () => base },
    'node:fs': {
      mkdirSync() {},
      readFileSync() { throw new Error('test key unavailable'); },
      writeFileSync() { throw new Error('test key unavailable'); },
    },
  })('./lib/ps2ae/outputs');
  const [withoutTicket] = await inaccessibleTickets.verifyPs2AeOutputs(line('optimized',file));
  assert.equal(withoutTicket.status,'optimized');
  assert.equal(withoutTicket.path,file);
  assert.equal(withoutTicket.ticket,undefined);
  assert.match(withoutTicket.detail,/下载和定位功能暂不可用/);
  const Result = load('./components/ps2ae/Ps2AeResult').default;
  const html = renderToStaticMarkup(createElement(Result, {reply: {status:'partial', message:'结果', outputs:rows},dismiss(){}}));
  assert.match(html,/v1 首页 &amp; #5_AE_2.psd/);
  assert.match(html, /href="\/api\/ps2ae\/download\?ticket=[^"]+"/u);
  assert.ok(!html.replace(/href="[^"]*"/gu, '').includes(rows[0].ticket), 'the signed ticket is used only as a download URL, not shown as user-facing content');
  assert.match(html, /保存清单/);
  assert.match(html, /定位文件/);
  const { deliveryList } = load('./components/ps2ae/Ps2AeResult');
  const text = deliveryList({ status:'partial', message:'请核对', outputs:rows });
  assert.ok(text.includes(file));
  for (const row of rows) if (row.ticket) assert.ok(!text.includes(row.ticket));
  assert.match(text, /仅安全清理/);
  assert.match(text, /保底副本，未优化/);
  assert.match(text, /未完成：Bad/);
  assert.match(text, /合成 - 保持图层大小/);
  assert.match(text, /PS2AE-Navigator.jsx/);
  assert.ok(text.includes(missing), 'missing-output paths stay visible in the downloadable report for recovery');
  assert.match(html,/仅安全清理/);
  assert.match(html,/保底副本，未优化/);
  assert.match(html,/复制路径/);
  assert.match(html,/href="\/api\/ps2ae\?asset=navigator"/);
  assert.match(html,/download="PS2AE-Navigator.jsx"/);
  assert.doesNotMatch(html,/href="file:/);
});

test('PS2AE chat task updates the original assistant message and keeps its input turn', () => {
  const { updatePs2AeTaskMessage } = load('./lib/ps2ae/chat-task');
  const startedAt = 123;
  const running = { taskId:'task-1', status:'running', inputFiles:['原稿.psd'], startedAt, updatedAt:startedAt };
  const activeRun = { id:'run-1', role:'assistant', content:'其他任务正在运行', pending:true, assistantRun:{runId:'agent-run-1',pendingSince:startedAt} };
  const initial = updatePs2AeTaskMessage([activeRun], running, {
    id:'user-1', role:'user', content:'整理 Photoshop 图层（本机任务）', createdAt:startedAt,
  });
  assert.deepEqual(initial.map(message => message.id), ['run-1','user-1','ps2ae-task-1']);
  const finished = updatePs2AeTaskMessage(initial, {
    ...running, status:'completed', updatedAt:456,
    reply:{ status:'completed', message:'整理完成', outputs:[{ status:'optimized', path:'C:\\原稿_AE.psd', ticket:'signed-ticket', detail:'已保留画板。' }] },
  });
  assert.equal(finished.length,3);
  assert.equal(finished[0].id,'run-1');
  assert.equal(finished[1].content,'整理 Photoshop 图层（本机任务）');
  assert.equal(finished[2].id,'ps2ae-task-1');
  assert.equal(finished[2].ps2AeTask.status,'completed');
  assert.equal(finished[2].ps2AeTask.reply.outputs[0].path,'C:\\原稿_AE.psd');
  const TaskMessage = load('./components/ps2ae/Ps2AeTaskMessage').default;
  const html = renderToStaticMarkup(createElement(TaskMessage,{ task:finished[2].ps2AeTask }));
  assert.match(html,/查看本次输入/);
  assert.match(html,/原稿\.psd/);
  assert.match(html,/下载 PSD/);
  assert.match(html,/查看处理报告/);
  assert.match(html,/原稿_AE\.psd/);
});

test('PS2AE download route requires an authenticated local browser and only forwards signed tickets', async () => {
  const calls = [];
  const { GET } = createTsRequire(process.cwd(), {
    '@/apps/api/ps2ae-composition': { ps2AeApplication:{ download: async (local,ticket) => {
      calls.push({local,ticket});
      return ticket === 'signed-ticket'
        ? { name:'整理 后_AE.psd', size:psd.length, body:new ReadableStream({ start(controller) { controller.enqueue(psd); controller.close(); } }) }
        : null;
    } } },
    '@/lib/auth': { isTrustedAppRequest: request => request.headers.get('x-auth') === 'yes', isLoopbackRequest: request => new URL(request.url).hostname === 'localhost' },
    '@/apps/api/agent-project-access-transport': { browserBinding: request => request.headers.get('sec-fetch-site') === 'same-origin' ? {} : null },
  })('./app/api/ps2ae/download/route');
  const call = (url, headers = { 'x-auth':'yes', 'sec-fetch-site':'same-origin' }) => GET(new Request(url, { headers }));
  assert.equal((await call('http://localhost/api/ps2ae/download?ticket=signed-ticket', {})).status,401);
  assert.equal((await call('http://lan/api/ps2ae/download?ticket=signed-ticket')).status,403);
  assert.equal((await call('http://localhost/api/ps2ae/download?ticket=signed-ticket', { 'x-auth':'yes' })).status,403);
  assert.equal((await call('http://localhost/api/ps2ae/download?ticket=signed-ticket&path=C%3A%5Cfile.psd')).status,400);
  const response = await call('http://localhost/api/ps2ae/download?ticket=signed-ticket');
  assert.equal(response.status,200);
  assert.equal(response.headers.get('content-length'),String(psd.length));
  assert.match(response.headers.get('content-disposition'),/filename\*=UTF-8''%E6%95%B4%E7%90%86%20%E5%90%8E_AE\.psd/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),psd);
  assert.deepEqual(calls,[{local:true,ticket:'signed-ticket'}]);
});

test('PS2AE file location requests require a local binding, a verified receipt and tool permission', async () => {
  let reveals = 0;
  const observer = new BufferedRuntimeObserver();
  let denied = false;
  const app = createPs2AeApplication({desktop:true, available:async () => true, script:async () => '', launch:async () => 'unavailable', reveal:async ticket => { reveals++; return ticket === 'valid'; }}, id => denied && id === 'native:' + PS2AE.reveal, () => observer);
  const {POST} = createTsRequire(process.cwd(), {
    '@/apps/api/ps2ae-composition': {ps2AeApplication:app},
    '@/lib/auth': {isTrustedAppRequest:()=>true,isLoopbackRequest:r=>new URL(r.url).hostname === 'localhost'},
    '@/apps/api/agent-project-access-transport': { browserBinding: r => r.headers.has('origin') ? {} : null },
  })('./app/api/ps2ae/route');
  const call = (host='localhost',ticket='valid',body) => POST(new Request('http://'+host+PS2AE.api,{method:'POST',body,headers:{
    origin:'http://localhost','X-Sanmao-PS2AE':'reveal','X-Sanmao-PS2AE-Result':ticket,
  }}));
  assert.equal((await call('lan')).status,403);
  assert.equal((await call('localhost','valid','D:/file.psd')).status,400);
  assert.equal((await call('localhost','')).status,400);
  denied = true;
  assert.equal((await call()).status,403);
  assert.equal(reveals,0);
  denied = false;
  assert.equal((await call('localhost','not-a-ticket')).status,404);
  assert.equal((await call()).status,200);
  assert.equal(reveals,2);
  assert.doesNotMatch(JSON.stringify(observer.snapshot()), /not-a-ticket/);
});

test('PS2AE Explorer selects just the verified output without a shell; stale and altered tickets are rejected', {skip:process.platform !== 'win32'}, async t => {
  const {base} = await temp(t);
  const file = path.join(base,'测试 1 & 2_AE.psd');
  await writeFile(file,psd);
  const calls = [];
  const outputs = createTsRequire(process.cwd(), {
    '@/lib/data-paths': { resolveLocalDataDir: () => base },
    'node:child_process': { spawn(...args) {
    calls.push(args);
    const child = new EventEmitter();child.unref = () => {};
    queueMicrotask(() => child.emit('spawn'));
    return child;
  }}})('./lib/ps2ae/outputs');
  const [result] = await outputs.verifyPs2AeOutputs('optimized\t'+encodeURIComponent(file)+'\tok');
  assert.equal(await outputs.revealPs2AeOutput(file),false);
  assert.equal(await outputs.revealPs2AeOutput('X'+result.ticket),false);
  assert.equal(await outputs.revealPs2AeOutput(result.ticket),true);
  await unlink(file);
  assert.equal(await outputs.revealPs2AeOutput(result.ticket),false);
  assert.equal(calls.length,1);
  assert.equal(path.basename(calls[0][0]),'explorer.exe');
  assert.deepEqual(calls[0][1],['/select,',file]);
  assert.equal(calls[0][2].shell,false);
});
