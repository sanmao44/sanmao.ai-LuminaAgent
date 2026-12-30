"""Plan contract, local protections, deterministic reuse; no API calls."""
import math
import re
from bridge import LoopError

MASTER = dict(power=(0,160),pace=(1,4),light=(0,200),width=(10,240),breath=(0,200),float=(0,200),wave=(0,200))
MODES = {"SWEEP":("light","flow","path","signal","frame","grow"), "BREATHE":("opacity","scale","pulse","rim","star"), "WAVE":("ring","ripple"),
         "FLOAT":("drift","advance"),"ROTATE":("turn",),"STATIC":("still",)}
NUMS = dict(phase=(0,1),stagger=(0,1),cycles=(1,6),width=(.01,.6),span=(.028,1),level=(0,1),dir=(-360,360))
BLOCK = re.compile(r"logo|标题|正文|读数|数值|数字|字幕|标识|二维码|正文|版权|商标|图例|文字|文案|标志|水印|单位|品牌|刻度值|\b(?:title|font|text|label|copyright|wordmark|logotype|caption|brand|kpi|glyph)\b",re.I)
DEFAULT = {"SWEEP":(.48,1.5),"WAVE":(.35,.8),"BREATHE":(.16,.7),"FLOAT":(.002,.012),"ROTATE":(1,1)}

def expect(condition, message):
    if not condition:
        raise LoopError(message)

def number(x, low, high, label):
    expect(type(x) in (int,float) and low<=x<=high and math.isfinite(x), f"{label} 应在 {low} 到 {high} 之间")
    return x

def fields(obj, keys):
    expect(type(obj) is dict and not set(obj).difference(keys), "计划含未知字段或非对象")

def master(obj):
    fields(obj,MASTER)
    for key,x in obj.items():
        number(x,*MASTER[key],key)
        if key=="pace": expect(type(x) is int,"周期倍率仅接受整数")
    return obj

def blocked(l):
    return bool(l.get("flags") or BLOCK.search(l["n"]) or l["k"] in ("text","comp"))

def bounds(l,op,comp):
    x,y,w,h=l["b"]
    if op["mode"]=="advance":
        d=math.radians(op["dir"]); span=op["amp"]*min(comp["w"],comp["h"])
        dx=span*math.cos(d)/comp["w"];dy=span*math.sin(d)/comp["h"]
        return min(x,x+dx),min(y,y+dy),max(x+w,x+w+dx),max(y+h,y+h+dy)
    if op.get("edge"):
        d=min(w*comp["w"],h*comp["h"])*op["band"]*1.25
        if op["edge"]=="bottom":y+=h-d/comp["h"]
        if op["edge"]=="right":x+=w-d/comp["w"]
        if op["edge"] in ("left","right"):w=d/comp["w"]
        else:h=d/comp["h"]
    fx=op["fx"]
    pads=op.get("halo",0)*min(comp["w"],comp["h"])*2
    if fx=="FLOAT": pads=min(comp["w"],comp["h"])*op["amp"]*1.2
    if fx=="WAVE" or op["mode"]=="scale":
        growth=op["amp"]+(.16 if op["mode"]=="ripple" else 0)
        dx,dy=w*growth/2,h*growth/2
    elif fx=="ROTATE":
        side=math.hypot(w*comp["w"],h*comp["h"])
        dx,dy=(side/comp["w"]-w)/2,(side/comp["h"]-h)/2
    else: dx,dy=pads/comp["w"],pads/comp["h"]
    return x-dx,y-dy,x+w+dx,y+h+dy

def route_segments(rows,ids,comp,op):
    # One moving ribbon across all arrowheads, including the gaps between layers.
    q=math.radians(op["dir"])
    dx,dy=math.cos(q)*comp["w"],math.sin(q)*comp["h"]
    spans=[]
    for i in ids:
        x,y,w,h=rows[i]["b"]
        x2,y2=(x+w)*dx,(y+h)*dy
        spans.append((min(x*dx,x2)+min(y*dy,y2),max(x*dx,x2)+max(y*dy,y2)))
    start=min(a for a,b in spans);length=max(b for a,b in spans)-start
    expect(length>0 and all((b-a)/length>.0001 for a,b in spans),"路线范围过大或没有宽度，请分段")
    return [[round((a-start)/length,7),round((b-a)/length,7)] for a,b in spans]

def fit_rail(rect,ids,rows,seq,comp,veto):
    """A separately drawn, full-length edge determines stroke thickness and stacking."""
    edge=rect["rail"]
    expect(len(ids)==1 and type(edge) is int and edge in rows and edge not in veto,"每个框只可引用一条可用的原边线")
    expect(not {"inset","stroke"}.intersection(rect),"引用原边线时自动匹配粗细和位置")
    panel,line=rows[ids[0]],rows[edge]
    expect(not blocked(line) and line["k"] in ("bitmap","stroke") and panel.get("g")==line.get("g") and
           seq.index(edge)<seq.index(ids[0]),"原边线须是同组内位于面板上方的独立可用线条")
    x,y,w,h=panel["b"];u,v,a,b=line["b"]
    width,height=comp["w"],comp["h"];side=min(w*width,h*height)
    expect(side>0,"面板没有可用的宽度或高度")
    horizontal=max(abs(u-x),abs(a-w),min(abs(v-y),abs(v+b-y-h)))<=.00004
    vertical=max(abs(v-y),abs(b-h),min(abs(u-x),abs(u+a-x-w)))<=.00004
    expect(horizontal!=vertical,"原边线与面板边缘未对齐")
    return number((b*height if horizontal else a*width)/side,.0005,.025,"原边线粗细")

def _compile(data, spec):
    fields(spec,("ops","master","v","rev","compId"))
    comp=data["comp"]
    expect(spec.get("rev",data["rev"])==data["rev"] and spec.get("v",1)==1 and
           spec.get("compId",comp["id"])==comp["id"],"计划已过期")
    controls=master({"pace":1,**master(spec.get("master",{}))})
    rows={l["id"]:l for l in data["layers"]}
    seq=list(rows)
    ops=spec.get("ops")
    expect(type(ops) is list and 0<len(ops)<=100,"需要 1–100 组明确的操作")
    veto=set();guard=set()
    for raw in ops:
        fields(raw,["fx","ids","scope","amp","mode","color","band","edge","blend","halo","frame","echoes",*NUMS])
        ids=raw.get("ids")
        expect(type(ids) is list and ids and all(type(i) is int and i in rows for i in ids) and len(set(ids))==len(ids),"图层 ID 无效或重复")
        if raw.get("fx")=="STATIC":
            fields(raw,("fx","ids","scope"))
            expect(raw.get("scope","area") in ("area","layer"),"静止范围须为 area 或 layer")
            veto.update(ids)
            if raw.get("scope")!="layer":guard.update(ids)
        else:expect("scope" not in raw,"scope 仅用于 STATIC")
    result=[]; used=set()
    for raw in ops:
        fx=raw.get("fx")
        expect(type(fx) is str and fx in MODES,"未知动效")
        ids=[i for i in raw["ids"] if i not in veto]
        if not ids: continue
        expect(not used.intersection(ids),"同层不能叠加两组动效")
        mode=raw.get("mode",MODES[fx][0])
        expect(mode in MODES[fx],"不支持的动画模式")
        frame=mode in ("frame","rim") or mode=="grow" and "frame" in raw
        path=mode=="path" or mode=="grow" and not frame
        expect("frame" not in raw or frame,"frame 仅用于矩形框线")
        expect("echoes" not in raw or mode=="ripple","echoes 仅用于圆点扩散")
        defaults=dict(cycles=1,phase=0,stagger=0,width=.105 if mode=="flow" else .17,span=.43 if fx=="SWEEP" else .68,
                      level=.6,dir=1 if fx=="ROTATE" or frame or path else (90 if mode=="drift" else 0))
        if frame:defaults.update(width=.085,span=1)
        op={k:number(raw.get(k,v),*NUMS[k],k) for k,v in defaults.items()}
        expect(type(op["cycles"]) is int,"循环次数必须为整数")
        if fx=="ROTATE" or path or frame: expect(op["dir"] in (-1,1),"方向应为 ±1")
        if fx=="SWEEP" or fx=="WAVE" or mode in ("pulse","advance"):
            expect(op["span"]*10/(op["cycles"]*controls["pace"])>=.28-1e-6,"单次通过太短，降低周期或增加 span")
        default,limit=(.012,.04) if mode=="scale" else DEFAULT[fx]
        if mode in ("pulse","signal"):default,limit=(.38,1)
        if mode=="ripple":default,limit=(1.65,3.2)
        if frame:default,limit=(.22 if mode=="rim" else .48,1)
        if mode=="advance":default,limit=(.035,.35)
        if mode=="star":default,limit=(.24,.55)
        color=raw.get("color","#E0F6FF")
        expect(isinstance(color,str) and re.fullmatch("#[0-9a-fA-F]{6}",color),"光色应为 #RRGGBB")
        op.update(ids=ids,fx=fx,mode=mode,amp=number(raw.get("amp",default),0,limit,"amp"),
                  color=[int(color[j:j+2],16)/255 for j in (1,3,5)]+[1])
        if frame:
            rect=raw.get("frame")
            expect(type(rect) is dict,"请确认矩形边界并给出 frame 对象，圆角用 radius")
            fields(rect,("radius","stroke","dual","inset","start","reach","rail"))
            dual=rect.get("dual",False)
            expect(type(dual) is bool and (not dual or mode=="frame"),"双向仅用于 frame 扫光")
            expect(mode=="frame" or not {"start","reach"}.intersection(rect),"起点与行程只用于 frame 光带")
            op["frame"]=dict(radius=number(rect.get("radius",0),0,.5,"radius"),
                             inset=number(rect.get("inset",0),0,.08,"inset"),
                             stroke=number(rect.get("stroke",.003),.0005,.025,"stroke"),dual=dual,
                             start=number(rect.get("start",0),0,1,"start"),reach=number(rect.get("reach",1),.02,1,"reach"))
            if "rail" in rect:
                op["frame"].update(rail=rect["rail"],stroke=fit_rail(rect,ids,rows,seq,comp,veto))
        if mode=="ripple":
            echoes=raw.get("echoes",1)
            expect(type(echoes) is int and 1<=echoes<=3,"同次扩散可有 1–3 道波纹")
            op["echoes"]=echoes
        if "blend" in raw:
            expect((frame or mode in ("signal","pulse")) and raw["blend"] in ("screen","tint"),"混合模式只用于框线、signal 或 pulse")
            op["blend"]=raw["blend"]
        if "halo" in raw:
            expect((frame or mode in ("signal","pulse")) and op.get("blend")!="tint","柔光只用于滤色框线、流光或亮起")
            op["halo"]=number(raw["halo"],0,.02,"halo")
        if "edge" in raw or "band" in raw:
            edge=raw.get("edge")
            expect(mode=="signal" and edge in ("top","bottom","left","right"),"edge 仅用于 signal 的单边光带")
            axis=90 if edge in ("left","right") else 0
            op["dir"]=raw.get("dir",axis)
            expect((op["dir"]-axis)%180==0,"扫光方向须平行于指定边")
            op.update(edge=edge,band=number(raw.get("band",.012),.001,.08,"band"))
        if mode=="signal":
            expect(not op["stagger"],"signal 已按空间位置接力，无需 stagger")
            op["segments"]=route_segments(rows,ids,comp,op)
        for i in ids:
            l=rows[i]
            expect(not blocked(l),f"已保护 {i} · {l['n']}")
            expect(not path or l["k"]=="stroke","仅单笔画 Shape 可沿路径流动或生长")
            if frame:
                w,h=l["b"][2:]
                expect(min(w*comp["w"],h*comp["h"])>=.01*min(comp["w"],comp["h"]),
                       "框过窄，改用沿线流光")
            expect(mode!="signal" or l["k"]=="bitmap","位图用 signal，形状描边用 path")
            if mode=="ripple":
                w,h=l["b"][2:]
                expect(.65<=w*comp["w"]/max(.001,h*comp["h"])<=1.55,"扩散环仅用于可确认圆心的独立节点")
            x,y,r,b=bounds(l,op,comp)
            if fx in ("FLOAT","ROTATE","WAVE") or mode=="scale":
                expect(x>=-.001 and y>=-.001 and r<=1.001 and b<=1.001, f"{i} 运动可能越出画幅")
            anchor=op.get("frame",{}).get("rail",i)
            for j in seq[seq.index(anchor)+1:]:
                z=rows[j]
                if j not in guard and "protect" not in z.get("flags",[]) and not BLOCK.search(z["n"]):continue
                u,v,w,h=z["b"]
                if frame:
                    bw,bh=l["b"][2:]
                    f=op["frame"]; pad=(f["inset"]+f["radius"]*.3+f["stroke"])*min(bw*comp["w"],bh*comp["h"])
                    pad+=4*op.get("halo",0)*min(comp["w"],comp["h"])
                    px,py=pad/comp["w"],pad/comp["h"]
                    if u>=x+px and v>=y+py and u+w<=r-px and v+h<=b-py:continue
                expect(x>=u+w or y>=v+h or r<=u or b<=v,f"{i} 可能遮挡下方受保护的 {j}")
        used.update(ids);result.append(op)
    expect(result,"无可执行图层，保留原稿。")
    return dict(v=1,rev=data["rev"],compId=comp["id"],master=controls,ops=result,still=sorted(guard))

def compile_plan(data,spec):
    expect(type(spec) is dict,"页面计划须为对象")
    loop={k:v for k,v in spec.items() if k!="responses"}
    if "story" in loop:
        from beats import sequence
        result=sequence(data,loop,_compile)
    else:result=_compile(data,loop)
    rails={o["frame"]["rail"] for o in result["ops"] if "rail" in o.get("frame",{})}
    expect(not rails.intersection(i for op in result["ops"] for i in op["ids"]),"引用的原边线需要保持静止")
    if "responses" in spec:
        from responses import responses
        result["responses"]=responses(data,spec["responses"],loop.get("story",loop.get("ops",[])))
    return result

def suggest(data):
    targets=[l for l in data["layers"] if not blocked(l)]
    groups=[
        ("SWEEP",r"流光|数据流|光路|传输线|光轨|连线|连接线|光带|边框|rim|rail|trace|light ring|线路|baseline|stroke",dict(mode="flow",span=.53)),
        ("BREATHE",r"光晕|氛围光|背光|辉光|bloom|glow|soft light|halo",dict(phase=.18,amp=.22)),
        ("WAVE",r"信号点|定位点|节点|data point|beacon|pulse|node",dict(phase=.42,stagger=.085,amp=.48))]
    ops=[]
    for fx,pat,opts in groups:
        ids=[]
        for l in targets:
            if not re.search(pat,l["n"],re.I) and not (fx=="SWEEP" and l["k"]=="stroke"): continue
            if l["k"]=="stroke" and fx=="SWEEP": opts=dict(mode="path",span=.65)
            candidate=dict(fx=fx,ids=ids+[l["id"]],**opts)
            try: compile_plan(data,dict(ops=ops+[candidate]))
            except LoopError: continue
            ids=candidate["ids"]
            if len(ids)>=(4 if fx=="WAVE" else 1):break
        if ids:ops.append(dict(fx=fx,ids=ids,**opts))
    return dict(ops=ops)

def reuse(before,after,spec):
    a,b=before["layers"],after["layers"]
    expect(len(a)==len(b) and all(before["comp"][k]==after["comp"][k] for k in ("w","h","dur","fps")),"版式不一致")
    remap={}
    for l,r in zip(a,b):
        expect(all(l.get(k)==r.get(k) for k in ("n","g","k","flags")) and
               all(abs(x-y)<.002 for x,y in zip(l["b"],r["b"])),"图层、方向或保护区已变化，须独立看稿。")
        remap[l["id"]]=r["id"]
    result=dict(master=spec.get("master",{}))
    for name in ("story","ops","responses"):
        if name not in spec:continue
        result[name]=[]
        for op in spec[name]:
            rail=op.get("frame",{}).get("rail")
            for i in op["ids"]+([rail] if rail is not None else []):
                old=next(l for l in a if l["id"]==i)
                new=next(l for l in b if l["id"]==remap[i])
                if op.get("fx")!="STATIC":
                    expect(old.get("ink") and old.get("ink")==new.get("ink"),
                           "目标图形、箭头方向或颜色发生变化，或缺少主线图像，请重新看稿")
            copy=dict(op,ids=[remap[i] for i in op["ids"]])
            if rail is not None:copy["frame"]=dict(op["frame"],rail=remap[rail])
            result[name].append(copy)
    return result
