import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { createTsRequire } from './ts-require.mjs';

const load=createTsRequire(process.cwd());
const { readPs2AeScript }=load('./lib/ps2ae/scripts');
const program=(await readPs2AeScript('navigator')).replace(/^\uFEFF?#target[^\n]+/,'');
const equal=(a,b)=>assert.deepEqual(Array.from(a),b);
const close=(a,b)=>a.forEach((n,i)=>assert.ok(Math.abs(n-b[i])<1e-6));
const prop=value=>({value,keys:[],valueAtTime(){return this.value;},setValue(v){this.value=v;},
  setValueAtTime(t,v){this.keys.push([t,v]);}});
const group=entries=>({property(key){return entries[key];}});
const arch={closed:true,vertices:[[0,10],[100,10]],inTangents:[[0,0],[0,120]],outTangents:[[0,120],[0,0]]};

function timeline() {
  const events=[],items=[];
  let counter=0;
  class TextLayer {}
  class CompItem {
    id=1; width=1000; height=650; duration=8; time=1; frameDuration=1/30;
    get numLayers(){return items.length;}
    get selectedLayers(){return items.filter(l=>l.selected);}
    layer(i){return items[i-1];}
    openInViewer(){app.project.activeItem=this;}
    layers={addNull:()=>add('null',{nullLayer:true}),addShape:()=>add('shape',{shape:true})};
  }
  const comp=new CompItem();
  const ctx=vm.createContext({CompItem,TextLayer,MaskMode:{ADD:1},TrackMatteType:{ALPHA:'alpha'}});
  const {motion,geometry:g,index,filter}=vm.runInContext(program,ctx);
  const app=ctx.app={project:{activeItem:comp},findMenuCommandId:s=>s==='Convert to Editable Text'?123:0,
    beginUndoGroup:()=>events.push('begin'),endUndoGroup:()=>events.push('end'),
    executeCommand(id){
      const [selected]=comp.selectedLayers;
      assert.equal(id,123); assert.equal(comp.selectedLayers.length,1);
      assert.ok(selected.duplicateOf);
      events.push('convert');
      if(!selected.rejected)Object.setPrototypeOf(selected,TextLayer.prototype);
    }};
  function add(name,opts={}) {
    const transform={'ADBE Anchor Point':prop([0,0]),'ADBE Position':prop([10,20]),
      'ADBE Scale':prop([100,100]),'ADBE Rotate Z':prop(0)};
    const masks=[],contents={values:{},addProperty(name){
      const props=this.values[name]={};
      return {property:key=>props[key]=prop(0)};
    }};
    const layer={name,id:++counter,enabled:true,selected:true,width:200,height:150,
      containingComp:comp,inPoint:0,outPoint:8,startTime:0,stretch:100,
      source:{file:{name:'海报.PSD'}},transform,masks,contents,
      get index(){return items.indexOf(this)+1;},
      property(key){
        if(key==='ADBE Transform Group')return group(transform);
        if(key==='ADBE Mask Parade')return {numProperties:masks.length,property:n=>masks[n-1]};
        if(key==='ADBE Root Vectors Group')return contents;
      },
      duplicate(){return add(this.name,{duplicateOf:this,rejected:this.rejected});},
      setParentWithJump(layer){this.parent=layer;},
      remove(){items.splice(items.indexOf(this),1);},
      moveBefore(l){this.remove();items.splice(items.indexOf(l),0,this);},
      ...opts};
    items.unshift(layer);
    return layer;
  }
  function mask(l,extra={}){
    const m={maskMode:1,...group({'ADBE Mask Shape':prop(arch),'ADBE Mask Feather':prop([0,0]),
      'ADBE Mask Offset':prop(0),'ADBE Mask Opacity':prop(100)}),...extra};
    l.masks.push(m);return m;
  }
  const act=(op,slot=4,width=3,frames=12,display=false)=>motion.run(comp,comp.selectedLayers,index,op,slot,width,frames,display);
  function dialog(choose) {
    const buttons = new Map(), sections = [];
    let result = 0;
    ctx.Window = class {
      preferredSize = {};
      add(kind, _, label) {
        const item = new ctx.Window();
        if(kind==='panel') sections.push(label);
        if(kind==='button') buttons.set(label,item);
        return item;
      }
      close(n) { result=n; }
      show() {
        if(choose) {
          assert.ok(buttons.has(choose),'missing action '+choose);
          buttons.get(choose).onClick();
        }
        return result;
      }
    };
    const message=motion.open(index);
    return {message,sections,buttons:[...buttons.keys()]};
  }
  return {comp,app,act,add,g,events,mask,index,filter,items,alpha:motion.alpha,dialog};
}

function preparedMatte() {
  const timelineData = timeline();
  const { add } = timelineData;
  const footage = () => ({file:{ name:'Card.psd', exists:true, fsName:'D:/Work/Card.psd' }});
  const view=add('外观 [PS2AE 17]',{source:footage(),selected:false});
  const art=add('原图 [PS2AE 17]',{source:footage(),enabled:false,
    setTrackMatte(layer,type) {
      this.hasTrackMatte=true;this.trackMatteLayer=layer;this.trackMatteType=type;layer.isTrackMatte=true;
      if (this.fail) throw Error('cannot connect');
    },
    removeTrackMatte() {
      this.trackMatteLayer.isTrackMatte=false;
      this.trackMatteLayer=null;this.hasTrackMatte=false;
    }});
  const matte=add('蒙版 · Alpha [PS2AE 17]',{source:footage(),enabled:false,selected:false});
  return {...timelineData,view,art,matte};
}

test('a manual PSD starts on the appearance layer and can toggle a real Alpha pair without removing keys',()=>{
  const {alpha,comp,matte,art,view,act,events,filter,index}=preparedMatte();
  const pair=alpha.read(comp);
  assert.equal(pair.art,art);
  assert.equal(alpha.read(comp,{fsName:'C:/Different/Card.psd'}),null);
  assert.equal(alpha.find(comp,art).mask,matte);
  assert.ok(alpha.available(pair));
  assert.deepEqual([matte.enabled,art.enabled,view.enabled],[false,false,true]);
  assert.equal(filter(index(comp).items,'',7,false)[0].layer,matte);
  assert.match(act('alphaOn'), /独立 Alpha/);
  assert.equal(alpha.linked(pair),true);
  assert.deepEqual([matte.enabled,art.enabled,view.enabled],[false,true,false]);
  matte.transform['ADBE Position'].isTimeVarying=true;
  matte.transform['ADBE Position'].setValueAtTime(1,[25,65]);
  assert.match(act('alphaOff'),/原外观/);
  assert.deepEqual([matte.enabled,art.enabled,view.enabled],[false,false,true]);
  assert.equal(alpha.linked(pair),true);
  act('alphaOn');
  assert.deepEqual(matte.transform['ADBE Position'].keys,[[1,[25,65]]]);
  act('alphaMask');
  assert.equal(comp.selectedLayers[0],matte);
  act('alphaArt');
  assert.equal(comp.selectedLayers[0],art);
  assert.equal(events.filter(e=>e==='begin').length,events.filter(e=>e==='end').length);
});

test('matte dialog shows the actual next action, with no unrelated text or stroke actions',()=>{
  const {dialog,art,view,matte,comp}=preparedMatte();
  assert.deepEqual(dialog().buttons,['连接 Alpha 遮罩','取消']);
  dialog('连接 Alpha 遮罩');
  assert.equal(art.enabled,true);
  const active=dialog();
  assert.deepEqual(active.sections,['像素蒙版 · 独立遮罩']);
  assert.deepEqual(active.buttons,['选中蒙版','选中原图','切回原外观','取消']);
  dialog('切回原外观');
  assert.equal(view.enabled,true);
  assert.deepEqual(dialog().buttons,['使用独立遮罩','取消']);
  dialog('使用独立遮罩');
  assert.equal(view.enabled,false);
  dialog('选中蒙版');
  assert.equal(comp.selectedLayers[0],matte);
});

test('navigator follows the moving matte for hits without expanding to the unmasked source',()=>{
  const {comp,matte,art,view,act,filter,index}=preparedMatte();
  matte.width=30;
  matte.transform['ADBE Position'].valueAtTime=t=>[30+t*10,20];
  const hits=(x,t)=>filter(index(comp,t).items,'',0,false,{x,y:28,pad:0}).map(r=>r.layer);
  assert.equal(hits(20,1)[0],view);
  act('alphaOn');
  assert.equal(index(comp,1).items[0].alphaActive,true);
  assert.equal(hits(20,1).length,0);
  assert.equal(hits(45,1)[0],art);
  assert.equal(hits(45,3).length,0);
  assert.equal(hits(80,3)[0],art);
  act('alphaOff');
  assert.equal(index(comp,1).items[0].alphaActive,false);
  assert.equal(hits(20,3)[0],view);
});

test('a matte outside the canvas or away from its artwork leaves no phantom hit on its precomp',()=>{
  const {comp,matte,art,view,act,filter,index}=preparedMatte();
  act('alphaOn');
  const root=new comp.constructor();
  const outer={...view,enabled:true,source:comp,containingComp:root,width:1000,height:650};
  Object.defineProperties(root,{numLayers:{value:1},layer:{value:()=>outer}});
  const hits=()=>filter(index(root).items,'',0,false,{x:42,y:49,pad:0});
  assert.equal(hits()[0].layer,art);
  for(const x of [-500,320,1300]) {
    matte.transform['ADBE Position'].valueAtTime=()=>[x,20];
    assert.equal(hits().length,0);
    assert.equal(filter(index(root).items,'',7,false)[0].layer,matte);
  }
  matte.threeDLayer=true;
  assert.equal(hits()[0].layer,art);
  matte.threeDLayer=false;
  act('alphaOff');
  assert.equal(hits()[0].layer,view);
});

test('foreign or modified timelines cannot be connected by name, and a failed host call restores visibility',()=>{
  for(const change of [
    p=>{p.view.name='外观 [PS2AE 18]';},p=>{p.art.source.file.fsName='D:/Different/Card.psd';},
    p=>{p.matte.source.file.exists=false;},p=>{p.art.locked=true;},p=>{p.art.setTrackMatte=undefined;},
    p=>{p.matte.solo=true;},p=>{p.matte.parent=p.view;},p=>{p.art.hasTrackMatte=true;},
    p=>{p.view.guideLayer=true;},p=>{p.art.transform['ADBE Position'].isTimeVarying=true;},
    p=>{p.art.fail=true;},p=>{p.add('Another',{selected:false});},
  ]){
    const p=preparedMatte();change(p);
    assert.throws(()=>p.act('alphaOn'));
    assert.deepEqual([p.matte.enabled,p.art.enabled,p.view.enabled],[false,false,true]);
    assert.ok(!p.matte.isTrackMatte);
  }
  const p=preparedMatte();
  p.act('alphaOn');
  p.art.trackMatteType='luma';
  assert.throws(()=>p.act('alphaOff'));
  assert.equal(p.art.trackMatteType,'luma');
});

test('Bezier bounds include real curve extrema and reject uncertain mask footprints',()=>{
  const {add,g,mask}=timeline();
  const l=add('curve'),m=mask(l);
  equal(g.curve(arch),[0,10,100,100]);
  equal(g.masked(l,0),[0,10,100,100]);
  equal(g.point(g.masked(l,0),7),[50,100]);
  assert.equal(g.curve({...arch,closed:false}),null);
  assert.equal(g.curve({...arch,inTangents:[]}),null);
  for(const [key,value] of [['inverted',true],['maskMode',2],['rotoBezier',true]]){
    const before=m[key];m[key]=value;assert.equal(g.masked(l,0),null);m[key]=before;
  }
  for(const [key,value] of [['ADBE Mask Feather',[0,1]],['ADBE Mask Offset',-1],['ADBE Mask Opacity',0],
    ['ADBE Mask Shape',{...arch,featherSegLocs:[0]}]]){
    const p=m.property(key),before=p.value;p.value=value;assert.equal(g.masked(l,0),null);p.value=before;
  }
  m.property('ADBE Mask Shape').numKeys=2;
  assert.equal(g.masked(l,0),null);
  assert.equal(g.fromRows(null),null);
  assert.equal(g.fromRows({items:[{box:[0,0,1,2],uncertain:true}]}),null);
});

test('a bottom pivot preserves world space under rotation, negative scale and nonuniform stretch',()=>{
  const {add,g,mask,act,events}=timeline();
  const l=add('Dial');mask(l);
  l.transform['ADBE Rotate Z'].value=35;
  l.transform['ADBE Scale'].value=[-80,150];
  const c=g.controls(l),before=[[0,0],[100,150]].map(p=>g.world(c,p));
  act('anchor',7);
  equal(c.anchor.value,[50,100]);
  close(g.world(c,[0,0]),before[0]); close(g.world(c,[100,150]),before[1]);
  assert.match(act('anchor',7),/已在/);
  assert.deepEqual(events,['begin','end','begin','end']);
});

test('selection checks fail before edits, cancel uncertain geometry and roll back failed multi-layer changes',()=>{
  const {add,mask,comp,act,events}=timeline();
  const a=add('first'),b=add('second');
  for(const [key,value] of [['parent',{}],['locked',true],['hasTrackMatte',true],['adjustmentLayer',true],
    ['threeDLayer',true],['guideLayer',true],['preserveTransparency',true],['inPoint',2],['enabled',false]]){
    const previous=a[key];a[key]=value;assert.throws(()=>act('parent'));a[key]=previous;
  }
  const p=a.transform['ADBE Position'];
  for(const key of ['isTimeVarying','dimensionsSeparated','expressionEnabled','numKeys']){
    p[key]=1;assert.throws(()=>act('anchor'));p[key]=0;
  }
  mask(a,{inverted:true});assert.throws(()=>act('anchor'),/蒙版/);a.masks.length=0;
  assert.deepEqual(events,[]);
  p.setValue=()=>{throw Error('rejected');};
  assert.throws(()=>act('anchor'),/rejected/);
  equal(a.transform['ADBE Anchor Point'].value,[0,0]);
  equal(b.transform['ADBE Anchor Point'].value,[0,0]);
  equal(b.transform['ADBE Position'].value,[10,20]);
  assert.equal(comp.selectedLayers.length,2);
  assert.deepEqual(events,['begin','end']);
});

test('a common null covers the whole comp without reordering artwork, including negative coordinates',()=>{
  const {add,comp,items,act}=timeline();
  const a=add('A'), b=add('B');
  b.transform['ADBE Position'].value=[-90,-180];
  act('parent',7);
  assert.equal(items.length,3);
  const [parent]=comp.selectedLayers;
  assert.ok(parent.nullLayer);
  assert.equal(parent.startTime,0);
  assert.equal(parent.outPoint,comp.duration);
  assert.equal(a.parent,parent);assert.equal(b.parent,parent);
  equal(parent.transform['ADBE Position'].value,[60,170]);
  assert.equal(items[1],b); assert.equal(items[2],a);
});

test('outline copies tangents and applies exactly twelve frames at the playhead; bad paths never add a layer',()=>{
  const {add,comp,act,mask,items}=timeline();
  const layer=add('Ring');
  assert.throws(()=>act('stroke'),/蒙版/);
  const m=mask(layer,{rotoBezier:true});
  assert.throws(()=>act('stroke'),/贝塞尔/);m.rotoBezier=false;
  assert.throws(()=>act('stroke',4,0,12),/线宽/);
  assert.throws(()=>act('stroke',4,4,1.5),/整帧/);
  comp.time=7.75;assert.throws(()=>act('stroke'),/预留/);
  assert.equal(items.length,1);assert.equal(comp.selectedLayers[0],layer);
  comp.time=1;act('stroke');
  const [shape]=comp.selectedLayers,props=shape.contents.values;
  assert.equal(shape.parent,layer);assert.ok(shape.shape);
  assert.deepEqual(props['ADBE Vector Shape - Group']['ADBE Vector Shape'].value,arch);
  assert.deepEqual(props['ADBE Vector Filter - Trim']['ADBE Vector Trim End'].keys,[[1,0],[1.4,100]]);
  assert.equal(props['ADBE Vector Graphic - Stroke']['ADBE Vector Stroke Width'].value,3);
  assert.equal(layer.masks[0].property('ADBE Mask Shape').value,arch);
  layer.selected=true;shape.selected=false;
  act('stroke',4,2,0);
  assert.deepEqual(comp.selectedLayers[0].contents.values['ADBE Vector Filter - Trim']['ADBE Vector Trim End'].keys,[]);
});

test('editable copies start hidden, use stable IDs, never stack, and can be found and switched both ways',()=>{
  const {add,comp,events,act,filter,index}=timeline();
  const src=add('标题');
  act('text');
  const [copy]=comp.selectedLayers;
  assert.equal(copy.comment,'PS2AE type '+src.id);
  assert.ok(!copy.enabled && src.enabled);
  copy.name='Renamed';
  const rows=index(comp).items;
  assert.equal(filter(rows,'',6,true).length,1);
  assert.equal(filter(rows,'',6,false).length,0);
  src.selected=true;copy.selected=false;
  assert.match(act('text'),/没有新建/);
  assert.equal(comp.numLayers,2);
  assert.equal(events.filter(e=>e==='convert').length,1);
  act('find');assert.equal(comp.selectedLayers[0],copy);
  act('switch');assert.ok(copy.enabled && !src.enabled);
  act('switch');assert.ok(!copy.enabled && src.enabled);
  src.enabled=false;assert.throws(()=>act('switch'),/只打开/);
  assert.ok(!copy.enabled && !src.enabled);
  src.enabled=true;
  const duplicate=Object.assign(Object.create(Object.getPrototypeOf(copy)),{comment:copy.comment,id:123});
  // A second copy carrying the same tag makes a switch ambiguous.
  const other=add('Copy',{...duplicate,selected:false,enabled:false});
  Object.setPrototypeOf(other,Object.getPrototypeOf(copy));
  assert.throws(()=>act('switch'),/唯一/);
  assert.ok(!copy.enabled && src.enabled && !other.enabled);
});

test('non-PSD, unsupported language and failed text conversion keep the original visibility and selection',()=>{
  const {add,comp,app,act,events}=timeline();
  const src=add('Not a type layer',{rejected:true});
  const foreign=add('PSD text',{source:{file:{name:'title.png'}}});
  act('text');
  assert.deepEqual(comp.selectedLayers,[foreign,src]);assert.equal(comp.numLayers,2);
  assert.deepEqual(events,['begin','convert','end']);
  app.findMenuCommandId=()=>0;
  assert.throws(()=>act('text'),/文字转换/);
  assert.deepEqual(comp.selectedLayers,[foreign,src]);
  assert.ok(src.enabled && foreign.enabled);
});
