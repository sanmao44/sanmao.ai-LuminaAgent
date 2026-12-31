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
const { artworkReader } = load('./lib/figma-psd/transfer');
const { buildCroppedPsdBytes } = load('./lib/image-layer-export');
const { aeScript, makeBundle } = load('./lib/figma-psd/animation');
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
