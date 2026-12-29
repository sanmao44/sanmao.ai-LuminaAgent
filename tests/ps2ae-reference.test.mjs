import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import sharp from 'sharp';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { psdReference } = load('./lib/ps2ae/psd-reference');
const { readPhotoshopLayerRecords } = load('./lib/photoshop-layer-records');
const { buildLayeredPsdBytes } = load('./lib/image-layer-export');
const { readPs2AeScript } = load('./lib/ps2ae/scripts');

const pixels = new Uint8ClampedArray([100,50,30,255, 20,0,40,255]);
const design = new Blob([buildLayeredPsdBytes({width:2,height:1,composite:pixels,
  layers:[{name:'hidden',visible:false,opacity:100,pixels:new Uint8ClampedArray(8).fill(255)},
    {name:'art',visible:true,opacity:100,pixels}]})]);
const header = await readPhotoshopLayerRecords(design,'PSD');
const rgb = async image => Array.from(await sharp(image).removeAlpha().raw().toBuffer());

test('a navigator reference uses the final composite only and returns a bounded PNG',async()=>{
  const picture=await psdReference(design,header);
  const meta=await sharp(picture).metadata();
  assert.equal(meta.format,'png');
  assert.deepEqual([meta.width,meta.height],[2,1]);
  assert.deepEqual(await rgb(picture),[100,50,30,20,0,40]);
  const pixels=new Uint8Array(4001*3).fill(99);
  const wide=await psdReference(new Blob([new Uint8Array([0,0]),pixels]),{...header,width:4001,channels:3,compositeAt:0});
  assert.equal((await sharp(wide).metadata()).width,1500);
});

test('PackBits runs stay within a row, consume 16-bit samples correctly and skip auxiliary channels',async()=>{
  const layout={...header,compositeAt:0,channels:4,depth:16};
  const bytes=new Uint8Array([0,1, 0,5, 0,2, 0,6, 0,4,
    3,100,10,20,30, 253,12, 128,3,30,1,40,2, 1,2,3,4]);
  assert.deepEqual(await rgb(await psdReference(new Blob([bytes]),layout)),[100,12,30,20,12,40]);
  for(const bad of [bytes.slice(0,9),bytes.slice(0,-6),bytes.with(10,4),bytes.with(15,251),
    bytes.with(10,128),bytes.with(1,2),bytes.with(6,255),bytes.with(3,0)]){
    assert.equal(await psdReference(new Blob([bad]),layout),undefined);
  }
  for(const change of [{depth:32},{mode:'CMYK'},{channels:2},{psb:true},{width:10000,height:8000}]){
    assert.equal(await psdReference(new Blob([bytes]),{...layout,...change}),undefined);
  }
});

test('the AE panel checks a selected PNG before display and never imports the reference', async()=>{
  const data=await psdReference(design,header);
  const read=[];
  const ctx=vm.createContext({ScriptUI:{newImage(file){read.push(file.name);return {size:[2,1]};}}});
  const script=(await readPs2AeScript('navigator')).replace(/^\uFEFF?#target[^\n]+/,'');
  const {referenceImage}=vm.runInContext(script,ctx);
  const file={exists:true,name:'test.png',length:data.length,open:mode=>mode==='r',
    read:n=>data.toString('latin1',0,n),close(){}};
  assert.deepEqual(referenceImage(file,200,100).size,[2,1]);
  assert.throws(()=>referenceImage(file,100,300),/宽高比/);
  assert.throws(()=>referenceImage({...file,name:'test.psd'},2,1),/PNG/);
  assert.throws(()=>referenceImage({...file,length:30*1024**2},2,1),/PNG/);
  assert.throws(()=>referenceImage({...file,read:()=>''},2,1),/PNG/);
  assert.throws(()=>referenceImage({...file,read:n=>Buffer.from(data).fill(255,16,20).toString('latin1',0,n)},2,1),/像素/);
  assert.deepEqual(read,['test.png']);
});
