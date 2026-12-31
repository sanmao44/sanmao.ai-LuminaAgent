import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { parseDesignLink, artboards, safeBoardName, visibleBounds } = load('./packages/tool-runtime/figma-psd');
const { FIGMA_LIMIT } = load('./packages/contracts/figma-psd');
const { convertDesign } = load('./apps/api/figma-psd-application');
const { planMotionFolders, organizeMotionBoard } = load('./packages/tool-runtime/figma-motion-folders');
const { fetchBoards, renderUrl } = load('./lib/figma-psd/figma');
const { filteredShapeRendering, filterHasSoftAlphaDependency } = load('./lib/figma-psd/svg');
const { artworkReader, readFigmaApi } = load('./lib/figma-psd/transfer');
const { FigmaRateLimitError, retryAfterSeconds } = load('./lib/figma-psd/rate-limit');
const { figmaDropShadowAlphaRepairs } = load('./lib/figma-psd/fidelity');
const { createFigmaSession } = load('./lib/figma-psd/figma');
const { appendSvgFiles, removeSvgFile } = load('./components/figma-psd/svg-selection');
const { buildCroppedPsdBytes } = load('./lib/image-layer-export');
const { aeScript, makeBundle } = load('./lib/figma-psd/animation');
const { downloadFigmaPlugin } = load('./lib/figma-psd/plugin-kit');
const { unzipSync, strFromU8 } = await import('fflate');

test('Figma links accept design, page, frame and multi-node IDs; reject credentials and lookalikes', () => {
  assert.deepEqual(parseDesignLink('https://www.figma.com/design/abcDEF123/Packaging?node-id=0-1'), {key:'abcDEF123',node:'0:1'});
  assert.deepEqual(parseDesignLink('https://www.figma.com/file/abcDEF123/Packaging?page-id=2:4'), {key:'abcDEF123',node:'2:4'});
  assert.deepEqual(parseDesignLink('https://figma.com/design/abcDEF123/Packaging'), {key:'abcDEF123'});
  assert.equal(parseDesignLink('https://www.figma.com/design/abcDEF123/a?node-id=I12-34%3BI56-78').node,'I12:34;I56:78');
  for(const bad of ['http://www.figma.com/design/abcDEF123/a','https://figma.com.evil.test/design/abcDEF123/a','https://user@figma.com/design/abcDEF123/a','https://www.figma.com/design/abcDEF123/a#attacker','javascript:alert(1)']) assert.throws(()=>parseDesignLink(bad));
});

test('board listing preserves top-level compositions and omits hidden, document and slice nodes', () => {
  const tree={id:'doc',name:'Packaging',type:'DOCUMENT',children:[{id:'page',name:'Page 1',type:'CANVAS',children:[{id:'one',name:'Cover',type:'FRAME'},{id:'hidden',name:'Hidden',type:'FRAME',visible:false},{id:'section',name:'Sets',type:'SECTION',children:[{id:'two',name:'Insert',type:'COMPONENT'},{id:'slice',name:'Slice',type:'SLICE'}]}]}]};
  assert.deepEqual(artboards(tree).map(board=>board.name),['Cover','Insert']);
  assert.equal(artboards({id:'f',name:'Frame',type:'FRAME',children:[]})[0].name,'Frame');
  assert.throws(()=>artboards({id:'root',type:'DOCUMENT',children:Array.from({length:FIGMA_LIMIT.boards+1},(_,i)=>({id:String(i),type:'FRAME',name:'board'}))}),/48/);
  assert.match(safeBoardName('../../CON: title\u202E.gpj',0),/^01 - /);
});

test('AE bounds retain the tightest real alpha pixels and validate channel dimensions', () => {
  const data=new Uint8ClampedArray(7*5*4); data[(1*7+2)*4+3]=1; data[(3*7+5)*4+3]=255;
  assert.deepEqual(visibleBounds(data,7,5),{left:2,top:1,width:4,height:3});
  assert.equal(visibleBounds(new Uint8ClampedArray(7),7,5),null);
  assert.equal(visibleBounds(new Uint8ClampedArray(7*5*4),7,5),null);
});

test('workbench distinguishes Figma file access from SANMAO platform authorization', () => {
  const Workbench = load('./components/figma-psd/FigmaPsdWorkbench').default;
  const markup = renderToStaticMarkup(createElement(Workbench));
  assert.match(markup,/这不是 SANMAO 平台授权/);
  assert.match(markup,/Figma 网页登录不会自动授权独立工具/);
  assert.match(markup,/file_content:read/);
  assert.match(markup,/本地 SVG/);
  assert.match(markup,/Figma 链接读取需要你自己的 Figma API 令牌/);
});

test('Figma API distinguishes rejected credentials and inaccessible file URLs', async t => {
  const previous=globalThis.fetch; t.after(()=>{globalThis.fetch=previous;});
  for (const [status, pattern] of [[401,/令牌无效或已失效.*HTTP 401/],[403,/HTTP 403.*令牌所属账号能打开/],[404,/令牌所属账号和文件分享权限/]]) {
    globalThis.fetch=async()=>new Response('',{status});
    await assert.rejects(fetchBoards({key:'abcDEF123'},'test-read-only-token',new AbortController().signal),pattern);
  }
});

test('Figma REST requests keep the read token on API calls and never send it to SVG hosts', async t => {
  const previous=globalThis.fetch; t.after(()=>{globalThis.fetch=previous;});
  const observed=[];
  globalThis.fetch=async (url,init={})=>{
    const address=String(url); observed.push({address,headers:init.headers||{}});
    if(address.includes('/files/limited')) return new Response('',{status:429,headers:{'Retry-After':'341760'}});
    if(address.includes('/files/abcDEF123/nodes?')) return new Response(JSON.stringify({nodes:{'0:1':{document:{id:'0:1',type:'FRAME',name:'Cover'}}}}),{status:200});
    if(address.includes('/images/abcDEF123?')) return new Response(JSON.stringify({images:{'0:1':'https://figma-abc.s3.us-west-2.amazonaws.com/figma-export.svg'}}),{status:200});
    if(address.includes('.s3.us-west-2.amazonaws.com/')) return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>',{status:200,headers:{'Content-Type':'image/svg+xml'}});
    return new Response('',{status:404});
  };
  assert.throws(()=>renderUrl('https://u:p@figma-abc.s3.us-west-2.amazonaws.com/file.svg'));
  assert.throws(()=>renderUrl('http://figma-abc.s3.us-west-2.amazonaws.com/file.svg'));
  const sources=await fetchBoards({key:'abcDEF123',node:'0:1'},'test-read-only-token',new AbortController().signal);
  assert.equal(sources.length,1);
  assert.match(await sources[0].read(new AbortController().signal),/<svg/);
  const apiRequests=observed.filter(request=>request.address.includes('api.figma.com'));
  assert.equal(apiRequests.length,2);
  assert.ok(apiRequests.every(request=>request.headers['X-Figma-Token']==='test-read-only-token'));
  const rasterRequest=observed.find(request=>request.address.includes('s3.us-west-2'));
  assert.ok(rasterRequest); assert.deepEqual(rasterRequest.headers,{});
  await assert.rejects(readFigmaApi('files/limited','test-read-only-token',new AbortController().signal), error => {
    assert.match(error.message,/Figma 链接读取已限流（HTTP 429/);
    assert.match(error.message,/建议在本地时间/);
    assert.match(error.message,/本地保字插件/);
    assert.ok(error instanceof FigmaRateLimitError);
    assert.equal(error.reported, true);
    assert.ok(Math.abs(error.retryAt - Date.now() - 341760 * 1000) < 1000);
    return true;
  });
});

test('Retry-After accepts valid seconds and dates; 429 reports plan, seat and the absolute retry time', () => {
  assert.equal(retryAfterSeconds('90',0),90);
  assert.equal(retryAfterSeconds(new Date(120_000).toUTCString(),0),120);
  assert.equal(retryAfterSeconds('341760',0),341760);
  assert.equal(retryAfterSeconds('not a date',0),undefined);
  const dated=new FigmaRateLimitError(new Headers({'Retry-After':'90','X-Figma-Plan-Tier':'starter','X-Figma-Rate-Limit-Type':'low'}),0);
  assert.equal(dated.retryAt,90_000);
  assert.equal(dated.plan,'Starter'); assert.equal(dated.tier,'View / Collab');
  assert.match(dated.message,/Starter · View \/ Collab/); assert.match(dated.message,/分钟后可重试/);
  assert.equal(new FigmaRateLimitError(new Headers(),0).reported,false);
});

test('shadow repair only changes Figma outer-shadow morphology on a live out-to-blend chain', () => {
  const alphaMatrix={localName:'feColorMatrix',input:'SourceAlpha',result:'hardAlpha',values:'0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0'};
  const shadow=[alphaMatrix,{localName:'feMorphology',input:'SourceAlpha',result:'effect1_dropShadow_5'},{localName:'feOffset'},
    {localName:'feGaussianBlur',result:null},{localName:'feComposite',input2:'hardAlpha',operator:'out'},
    {localName:'feColorMatrix'},{localName:'feBlend',input2:'BackgroundImageFix',result:'effect1_dropShadow_5'}];
  assert.deepEqual([...figmaDropShadowAlphaRepairs(shadow)],[ [1,'hardAlpha'] ]);
  for(const edit of [items=>items.filter(item=>item.localName!=='feColorMatrix'||item.result!=='hardAlpha'),
    items=>items.map(item=>item.localName==='feComposite'?{...item,operator:'arithmetic'}:item),
    items=>items.map(item=>item.localName==='feMorphology'?{...item,result:'effect1_innerShadow'}:item),
    items=>items.filter(item=>item.localName!=='feBlend')]) assert.equal(figmaDropShadowAlphaRepairs(edit(shadow)).size,0);
});

test('Figma sessions reuse a design and bounded SVGs across conversion settings', async t => {
  const previous=globalThis.fetch; t.after(()=>{globalThis.fetch=previous;});
  const calls=[];
  globalThis.fetch=async (url,init={})=>{
    const address=String(url);calls.push(address);
    if(address.includes('/files/abcDEF123/nodes?')) return new Response(JSON.stringify({nodes:{'0:1':{document:{id:'0:1',name:'Selected',type:'FRAME'}}}}));
    if(address.includes('/files/abcDEF123')) return new Response(JSON.stringify({document:{id:'root',name:'Test',type:'FRAME',children:[{id:'0:1',name:'Cover',type:'FRAME'}]}}));
    if(address.includes('/images/abcDEF123')) return new Response(JSON.stringify({images:{root:'https://figma-api.s3.us-west-2.amazonaws.com/export.svg','0:1':'https://figma-api.s3.us-west-2.amazonaws.com/export.svg'}}));
    if(address.includes('figma-api.s3.us-west-2.amazonaws.com')) return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><text id="Cover">Test</text></svg>');
    return new Response('',{status:404});
  };
  const session=createFigmaSession('test-read-only-token');
  const first=await session.resolve({key:'abcDEF123'},new AbortController().signal);
  const second=await session.resolve({key:'abcDEF123'},new AbortController().signal);
  assert.equal(second,first);assert.equal(calls.length,2);
  const original=await first[0].read(new AbortController().signal);assert.match(original,/<text/);assert.equal(calls.length,3);
  await first[0].read(new AbortController().signal);assert.equal(calls.length,3);
  assert.equal(session.status('https://www.figma.com/design/abcDEF123/Test').cached,true);
  await session.resolve({key:'abcDEF123',node:'0:1'},new AbortController().signal);
  assert.equal(calls.length,5);
});
test('a Figma 429 cools down the whole PAT and plan session, not just one file key', async t => {
  const original=globalThis.fetch; t.after(()=>{globalThis.fetch=original;});
  const attempts=[];
  globalThis.fetch=async url=>{
    const address=String(url);attempts.push(address);
    if(address.includes('/files/limited')) return new Response('',{status:429,headers:{'Retry-After':'60','X-Figma-Plan-Tier':'starter','X-Figma-Rate-Limit-Type':'low'}});
    return new Response('',{status:404});
  };
  const session=createFigmaSession('test-read-only-token');
  await assert.rejects(session.resolve({key:'limited'},new AbortController().signal),FigmaRateLimitError);
  await assert.rejects(session.resolve({key:'other'},new AbortController().signal),FigmaRateLimitError);
  assert.equal(attempts.length,1);
  assert.ok(session.status('https://www.figma.com/design/another/Other').limit);
});
test('a throttled image export reuses the successful file request and resumes only after cooldown', async t => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  const calls = [];
  let clock = Date.now();
  const session = createFigmaSession('local-test', () => clock);
  const ref = { key: 'demoFile' }, signal = new AbortController().signal;
  globalThis.fetch = async url => {
    const operation = new URL(url).pathname.split('/')[2];
    calls.push(operation);
    if (operation === 'files') return Response.json({ document: { id: '1:2', type: 'FRAME', name: 'Title' } });
    if (calls.length === 2) return new Response('', { status: 429, headers: { 'Retry-After': '12' } });
    return Response.json({ images: { '1:2': 'https://images.figma.com/vector.svg' } });
  };
  await assert.rejects(session.resolve(ref, signal), FigmaRateLimitError);
  const retry = session.status('https://figma.com/design/demoFile/Title').limit.retryAt;
  clock = retry - 1;
  await assert.rejects(session.resolve(ref, signal), FigmaRateLimitError);
  clock = retry;
  assert.equal((await session.resolve(ref, signal))[0].name, 'Title');
  assert.deepEqual(calls, ['files', 'images', 'images']);
  clock += 30 * 60_000;
  assert.equal(session.status('https://figma.com/design/demoFile/Title').cached, false);
  await session.resolve(ref, signal);
  assert.deepEqual(calls.slice(3), ['files', 'images']);
});

test('a failed manual refresh does not evict the usable board during a 429', async t => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  let count = 0;
  globalThis.fetch = async () => {
    if (++count === 1) return Response.json({ document: { id: '1:2', type: 'FRAME', name: 'Demo' } });
    if (count === 2) return Response.json({ images: { '1:2': 'https://images.figma.com/vector.svg' } });
    return new Response('', { status: 429, headers: { 'Retry-After': '60' } });
  };
  const session = createFigmaSession('local-test'), ref = { key: 'demoFile' }, signal = new AbortController().signal;
  const before = await session.resolve(ref, signal);
  await assert.rejects(session.resolve(ref, signal, true), FigmaRateLimitError);
  assert.equal(await session.resolve(ref, signal), before);
  assert.equal(count, 3);
});

test('native SVG text stays editable through one-effect-group wrappers but ambiguous groups are not guessed', t => {
  const previous = globalThis.Element;
  class SvgElementStub {
    constructor(localName, attrs = {}, children = [], text = '') {
      this.localName = localName; this.attrs = attrs; this.children = children; this.textContent = text;
      this.childNodes = text ? [{ textContent: text }] : children;
      this.style = { getPropertyValue: key => this.attrs.style?.[key] || '' };
      this.ownerDocument = { querySelector: () => null };
      for (const child of children) child.parentElement = this;
    }
    getAttribute(name) { return this.attrs[name] ?? null; }
    hasAttribute(name) { return Object.hasOwn(this.attrs, name); }
    querySelector(selector) { return selector === 'text' || selector === 'tspan' ? this.children.find(x => x.localName === selector) || this.children.flatMap(x => [x, ...x.children]).find(x => x.localName === selector) || null : null; }
    querySelectorAll(selector) { return selector === 'tspan' ? [] : this.querySelector(selector) ? [this.querySelector(selector)] : []; }
    closest() { return null; }
  }
  t.after(() => { globalThis.Element = previous; });
  globalThis.Element = SvgElementStub;
  const { textInfo } = load('./lib/figma-psd/svg-text');
  const text = new SvgElementStub('text', { fill: '#121212', 'font-family': 'Arial', 'font-size': '24', y: '30' }, [], 'Editable title');
  const group = new SvgElementStub('g', { 'data-sanmao-editable': '1', 'data-sanmao-font': 'Arial' }, [text]);
  const info = textInfo(group, undefined, 1);
  assert.equal(info?.value, 'Editable title');
  assert.equal(info?.font, 'Arial');
  assert.equal(info?.preserveAppearance, false);
  const sibling = new SvgElementStub('text', { fill: '#121212', 'font-family': 'Arial', 'font-size': '24' }, [], 'Second item');
  const ambiguous = new SvgElementStub('g', {}, [group, sibling]);
  assert.equal(textInfo(ambiguous, undefined, 1), undefined);
});

test('filtered edge repair follows only an output morphology-to-blur alpha chain', () => {
  assert.equal(filterHasSoftAlphaDependency([
    { localName: 'feMorphology', input: 'SourceAlpha', result: 'shadowAlpha' },
    { localName: 'feOffset', input: 'shadowAlpha', result: 'offsetAlpha' },
    { localName: 'feGaussianBlur', input: 'offsetAlpha', result: 'blurredShadow' },
    { localName: 'feComposite', input: 'blurredShadow', input2: 'SourceAlpha', result: 'shadowMask' },
    { localName: 'feBlend', input: 'SourceGraphic', input2: 'shadowMask', result: 'visibleResult' },
  ]), true);
  assert.equal(filterHasSoftAlphaDependency([
    { localName: 'feMorphology', input: 'SourceAlpha', result: 'shadowAlpha' },
    { localName: 'feGaussianBlur', input: 'SourceGraphic', result: 'unrelatedBlur' },
    { localName: 'feBlend', input: 'SourceGraphic', result: 'discardedResult' },
  ]), false);
  assert.equal(filterHasSoftAlphaDependency([
    { localName: 'feGaussianBlur', input: 'SourceAlpha', result: 'blurredAlpha' },
  ]), false);
});

test('SVG filtered geometry keeps antialiased gradient edges for faithful shadow rendering', () => {
  assert.equal(filteredShapeRendering('crispEdges'),'geometricPrecision');
  assert.equal(filteredShapeRendering('CrispEdges'),'geometricPrecision');
  assert.equal(filteredShapeRendering('optimizeSpeed'),'optimizeSpeed');
  assert.equal(filteredShapeRendering(null),null);
});

test('local SVG selection appends batches, deduplicates, reports invalid files, caps at 48 and removes by index', () => {
  const file=(name,size=1024,lastModified=1)=>({name,size,lastModified});
  const first=file('cover.svg'), second=file('insert.svg',2048,2), duplicate=file('COVER.SVG');
  const oversized=file('too-large.svg',FIGMA_LIMIT.svg+1,3);
  const result=appendSvgFiles([first],[second,duplicate,file('photo.png'),oversized]);
  assert.deepEqual(result.files,[first,second]);
  assert.deepEqual({added:result.added,duplicates:result.duplicates,invalid:result.invalid,oversized:result.oversized,overLimit:result.overLimit},{added:1,duplicates:1,invalid:1,oversized:1,overLimit:0});
  assert.deepEqual(removeSvgFile(result.files,0),[second]);
  const capped=Array.from({length:FIGMA_LIMIT.boards},(_,index)=>file(`board-${index}.svg`,100,index+1));
  const atLimit=appendSvgFiles(capped,[file('extra.svg',100,1000)]);
  assert.equal(atLimit.files.length,FIGMA_LIMIT.boards);
  assert.equal(atLimit.overLimit,1);
  assert.deepEqual(removeSvgFile(capped,-1),capped);
});

test('asset relay keeps same-origin POST verifiable and falls back to the browser', async t => {
  const previousFetch = globalThis.fetch;
  const previousLocation = globalThis.location;
  t.after(() => { globalThis.fetch = previousFetch; globalThis.location = previousLocation; });
  globalThis.location = { hostname: '127.0.0.1', protocol: 'http:' };
  const observed = [];
  const asset = 'https://figma-api.s3.us-west-2.amazonaws.com/figma-export.svg';
  globalThis.fetch = async (url, init = {}) => {
    observed.push({ url: String(url), init });
    if (String(url) === '/api/figma-psd/asset') return new Response('', { status: 404 });
    return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>', { status: 200 });
  };
  const svg = await artworkReader()(asset, new AbortController().signal);
  assert.match(svg, /<svg/);
  assert.equal(observed[0].url, '/api/figma-psd/asset');
  assert.equal(observed[0].init.referrerPolicy, 'same-origin');
  assert.equal(observed[0].init.headers['X-Sanmao-Figma-Asset'], 'svg');
  assert.equal(observed[0].init.body, asset);
  assert.equal(observed[1].url, asset);
  assert.equal(observed[1].init.referrerPolicy, 'no-referrer');
});

test('unnamed SVG layers get a few visual folders without reordering paint order', () => {
  const layers = Array.from({ length: 20 }, (_, i) => ({
    name: String(i + 1).padStart(3, '0') + '  图形 ' + (i + 1),
    bounds: { left: 10, top: i < 6 ? 20 : i < 13 ? 330 : 760, width: i < 2 ? 870 : 80, height: i < 2 ? 1218 : 50 },
  }));
  const folders = planMotionFolders(layers, 870, 1218);
  assert.ok(folders.length >= 2 && folders.length <= 5);
  assert.deepEqual(folders.map(folder => folder.first), [...folders].sort((a, b) => a.first - b.first).map(folder => folder.first));
  assert.ok(folders.every(folder => folder.count >= 2 && folder.first + folder.count <= layers.length));
  assert.ok(folders.some(folder => /主体图形|信息图形|装饰图形/.test(folder.name)));
});

test('fidelity moves only non-overlapping text forward and keeps folder runs in paint order', () => {
  const solid = (name, left, color, text = false) => ({ name, text: text ? { value: name, font: 'Arial', color: [1, 1, 1], size: 1 } : undefined,
    bounds: { left, top: 0, width: 1, height: 1 }, pixels: new Uint8ClampedArray([...color, 255]) });
  const layers = [solid('back', 0, [0,0,0]), solid('visible title', 2, [255,255,255], true),
    solid('foreground', 0, [255,0,0]), solid('caption under foreground', 0, [255,255,255], true)];
  const composite = items => {
    const out = new Uint8Array(3 * 4);
    for (const item of items) out.set(item.pixels, item.bounds.left * 4);
    return [...out];
  };
  const board = { name: 'test', width: 3, height: 1, layers, warnings: [] };
  const organized = organizeMotionBoard(board, true);
  assert.deepEqual(organized.layers.map(layer => layer.name), ['back', 'foreground', 'visible title', 'caption under foreground']);
  assert.deepEqual(composite(organized.layers), composite(layers));
  const folders = planMotionFolders(organized.layers, 3, 1, true);
  assert.ok(folders.length <= FIGMA_LIMIT.folders);
  assert.ok(folders.every(folder => folder.first + folder.count <= organized.layers.length));
});

test('application finishes good boards and reports isolated SVG failures', async () => {
  const statuses=[];
  const source = value=>({name:value,async read(){if(value==='broken.svg')throw Error('fixture error');return value;}});
  const ok=source('cover.svg'), broken=source('broken.svg'), second=source('insert.svg');
  const result=await convertDesign({files:[ok,broken,second]},{scale:1,split:'elements'},
    {resolve(){throw Error('unexpected Figma use');},async render(svg,entry){return{name:entry.name,width:1,height:1,layers:[{name:svg,bounds:{left:0,top:0,width:1,height:1},pixels:new Uint8ClampedArray(4)}],warnings:[]};}},
    new AbortController().signal,message=>statuses.push(message));
  assert.equal(result.boards.length,2); assert.equal(result.errors.length,1); assert.match(result.errors[0],/broken\.svg.*fixture error/);
  assert.ok(statuses.length>=4);
  await assert.rejects(convertDesign({files:[]},{scale:1,split:'elements'},{resolve(){throw Error();},async render(){throw Error();}},new AbortController().signal,()=>{}),/48/);
});

test('Photoshop PSD v1 keeps native canvas bounds, Unicode layer names, transparency and crop boxes', () => {
  const back={name:'001 深空底色',bounds:{left:0,top:0,width:6,height:5},pixels:new Uint8ClampedArray(6*5*4)};
  const front={name:'002 轨道·星环',bounds:{left:2,top:1,width:3,height:2},pixels:new Uint8ClampedArray(3*2*4)};
  for(let i=0;i<front.pixels.length;i+=4){front.pixels[i]=250;front.pixels[i+1]=210;front.pixels[i+2]=120;front.pixels[i+3]=255;}
  const composite=new Uint8ClampedArray(6*5*4); composite.fill(255);
  const bytes=buildCroppedPsdBytes(6,5,[back,front],composite);
  assert.equal(Buffer.from(bytes.subarray(0,4)).toString(),'8BPS');
  assert.equal(new DataView(bytes.buffer,bytes.byteOffset).getUint16(4),1);
  assert.equal(new DataView(bytes.buffer,bytes.byteOffset).getUint16(12),3);
  assert.equal(new DataView(bytes.buffer,bytes.byteOffset).getUint32(14),5);
  assert.equal(new DataView(bytes.buffer,bytes.byteOffset).getUint32(18),6);
  assert.ok(bytes.byteLength>6*5*4); assert.ok(Buffer.from(bytes).includes(Buffer.from('轨道')));
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  assert.equal(view.getInt16(42),2);
  let record=44;
  const records=[];
  for(let i=0;i<2;i++){
    const channels=view.getUint16(record+16);
    const nameOffset=record+42+6*channels;
    const nameLength=bytes[nameOffset];
    records.push({bounds:[view.getUint32(record+4),view.getUint32(record),view.getUint32(record+12),view.getUint32(record+8)],name:new TextDecoder().decode(bytes.subarray(nameOffset+1,nameOffset+1+nameLength))});
    record+=58+view.getUint32(record+54);
  }
  assert.deepEqual(records.map(layer=>layer.bounds),[[0,0,6,5],[2,1,5,3]]);
  assert.equal(records[0].name,'001 深空底色');
  assert.equal(records[1].name,'002 轨道·星环');
  assert.throws(()=>buildCroppedPsdBytes(6,5,[{...front,bounds:{...front.bounds,left:4}}],composite),/边界/);
});

test('Figma plugin bundle downloads only the allowlisted local text-preserving source files', async () => {
  const files={
    'manifest.json':'{"api":"1.0.0","networkAccess":{"allowedDomains":["none"]}}',
    'code.js':'figma.showUI(__html__);',
    'ui.html':'<meta charset="utf-8"><text>文字</text>',
    'README.txt':'Figma 本地导出',
  };
  const requests=[];
  const bytes=await downloadFigmaPlugin(async (url,init)=>{
    requests.push([url,init]);
    const name=String(url).split('/').at(-1);
    return files[name]?new Response(files[name]):new Response('',{status:404});
  });
  const packed=unzipSync(bytes);
  assert.deepEqual(Object.keys(packed).sort(),Object.keys(files).map(name=>'sanmao-figma-ae-plugin/'+name).sort());
  assert.match(strFromU8(packed['sanmao-figma-ae-plugin/ui.html']),/文字/);
  assert.ok(requests.every(([,init])=>init.credentials==='same-origin'&&init.cache==='no-store'));
  await assert.rejects(downloadFigmaPlugin(async()=>new Response('',{status:404})),/本地插件下载失败/);
});
test('AE package preserves safe Chinese PSD names, import mode, and browser bundle includes all files', () => {
  const entry={name:'01 - 环行计划',width:6,height:5,psd:new Uint8Array([56,66,80,83]),parts:[{name:'文字',bounds:{left:1,top:1,width:2,height:2},text:{value:'Orbit',font:'Arial',size:12}}]};
  const jsx=aeScript([entry]);
  assert.match(jsx,/COMP_CROPPED_LAYERS/); assert.match(jsx,/new File\(dir\.fullName \+ '\/' \+ job\.file\)/);
  assert.doesNotMatch(jsx,/encodeURIComponent/); assert.match(jsx,/\[T\]/); assert.match(jsx,/moveBefore/);
  assert.match(jsx,/getFontsByPostScriptName/); assert.match(jsx,/\[T backup\]/);
  assert.match(jsx,/Math\.abs\(sx\/sy - 1\)/); assert.match(jsx,/original\.enabled = visible/);
  const bundle=makeBundle([entry],true); assert.equal(bundle.filename,'Figma-AE.zip');
  const files=unzipSync(bundle.bytes);
  assert.ok(files['01 - 环行计划.psd']); assert.ok(files['Import-to-AE.jsx']); assert.ok(files['README.txt']);
  assert.match(strFromU8(files['README.txt']),/P \/ S \/ R/);
  assert.match(strFromU8(files['Import-to-AE.jsx']),/ImportAsType\.COMP_CROPPED_LAYERS/);
});
