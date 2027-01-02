"""Plan contract, local protections, deterministic reuse; no API calls."""
import math
import re
from bridge import LoopError

MASTER = dict(power=(0,160),pace=(1,4),light=(0,200),width=(10,240),breath=(0,200),float=(0,200),wave=(0,200),
              frame=(0,200),line=(0,200),surface=(0,200))
MODES = {"SWEEP":("light","flow","path","signal","frame","grow","dash"), "BREATHE":("opacity","scale","pulse","rim","star"), "WAVE":("trace",),
         "FLOAT":("drift","advance"),"ROTATE":("turn",),"STATIC":("still",)}
NUMS = dict(phase=(0,1),stagger=(0,1),cycles=(1,6),width=(.01,.6),span=(.028,1),level=(0,1),dir=(-360,360))
BLOCK = re.compile(r"logo|标题|正文|读数|数值|数字|字幕|标识|二维码|正文|版权|商标|图例|文字|文案|标志|水印|单位|品牌|刻度值|\b(?:title|font|text|label|copyright|wordmark|logotype|caption|brand|kpi|glyph)\b",re.I)
FRAME_NAME = re.compile(r"框|边界|范围框|面板|卡片|底板|窗口|界面|控件|按钮|frame|border|panel|card|window|widget|box|button",re.I)
TITLE_NAME = re.compile(r"主题|主标题|标题|题头|页标题|headline|heading|title",re.I)
HIGHLIGHT_NAME = re.compile(r"高亮|重点字|强调字|highlight|emphasis",re.I)
SURFACE_RESTRICTED = re.compile(r"logo|wordmark|logotype|版权|商标|品牌|水印|二维码|qr|读数|数值|数字|刻度|单位|kpi|value|number",re.I)
PHOTO_NAME = re.compile(r"照片|图片|产品|场景|主视觉|插画|photo|image|product|hero|render|portrait|illustration",re.I)
GLOW_NAME = re.compile(r"氛围光|底光|背景光|大范围光|广域光|柔光|辉光|泛光|光雾|glow|bloom|ambient[ _-]?light|light[ _-]?field",re.I)
WAVE_NAME = re.compile(r"wifi|wi[ -]?fi|无线|电波|波形|信号弧|信号波|波纹|涟漪|扩散|回波|雷达|sonar|ripple|waveform",re.I)
ROTATE_NAME = re.compile(r"旋转环|装饰环|转动|齿轮|罗盘|refresh|spinner|rotor|gear|dial",re.I)
DEFAULT = {"SWEEP":(.58,1.5),"WAVE":(.35,.8),"BREATHE":(.16,.7),"FLOAT":(.002,.012),"ROTATE":(1,1)}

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

def surface_allowed(l, surface, comp=None):
    """Permit independent text/image or an explicitly chosen shared component surface."""
    if surface=="group":
        return (l["k"]=="comp" and l.get("flags")==["shared"] and
                not SURFACE_RESTRICTED.search(l["n"]))
    if surface not in ("title","highlight") or l["k"] not in ("text","bitmap"):
        return False
    if l.get("flags") and l["flags"] != ["protect"]:
        return False
    if SURFACE_RESTRICTED.search(l["n"]):
        return False
    if surface == "title" and not TITLE_NAME.search(l["n"]):
        if comp is None:return False
        x,y,w,h=l["b"]
        if y>.26 or w<.18 or h<.018 or w/max(h,.001)<2.2:return False
    return True

def frame_candidate(l):
    """Trust pixel-reviewed frame evidence before falling back to a layer-name hint."""
    detected=l.get("frameCandidate")
    if type(detected) is bool:
        return detected and l["k"] in ("shape","bitmap") and l.get("flags") in (None,["protect"])
    return (l["k"] in ("shape","bitmap") and l.get("flags") in (None,["protect"]) and
            bool(FRAME_NAME.search(l["n"])))

def is_frame_target(l):
    return l["k"] in ("shape","bitmap") and (frame_candidate(l) or
        l.get("frameCandidate") is True and l.get("flags") in (None,["protect"]))

def blocked(l, surface=None, frame=False, comp=None, fx=None, mode=None, reviewed=False, trace=None):
    shared_frame=frame and l["k"]=="comp" and l.get("flags")==["shared"]
    shared_signal=(fx=="SWEEP" and mode=="signal" and reviewed and l["k"]=="comp" and l.get("flags")==["shared"])
    cutout_trace=(type(trace) is dict and trace.get("sourceMode")=="cutout" and trace.get("reviewed") is True and
                  trace.get("isolated") is True and trace.get("hideSource") is True and
                  trace.get("preserveRest") is True and trace.get("clearOfProtected") is True)
    reviewed_signal_line=(fx=="SWEEP" and mode=="signal" and reviewed and l["k"]=="bitmap" and
                          l.get("lineCandidate") is True and l.get("flags") in (None,["protect"]))
    cutout_protect=cutout_trace and l.get("flags")==["protect"] and l["k"]=="bitmap"
    rotated_path=(fx=="SWEEP" and mode in ("path","dash") and l["k"]=="stroke" and l.get("flags")==["rotated"])
    if l.get("flags") and not (frame and is_frame_target(l)) and not shared_frame and not shared_signal and not reviewed_signal_line and not rotated_path and not cutout_protect and not surface_allowed(l,surface,comp):
        return True
    if l["k"] == "comp":
        return not (shared_frame or shared_signal or surface_allowed(l,surface,comp))
    if surface_allowed(l,surface,comp) or frame and is_frame_target(l):
        return False
    if reviewed_signal_line:return False
    return bool(BLOCK.search(l["n"]) or l["k"] == "text") and not cutout_protect

def visible_candidate(l):
    """Show protected text and repeated precomp instances for visual planning."""
    rotated_path=not blocked(l,fx="SWEEP",mode="dash" if l.get("dash") is True else "path")
    return (not blocked(l) or rotated_path or is_frame_target(l) or l["k"] == "text" or
            surface_allowed(l,"title") or surface_allowed(l,"highlight") or
            l["k"]=="comp" and l.get("flags")==["shared"])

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
        growth=op["amp"]
        dx,dy=w*growth/2,h*growth/2
    elif fx=="ROTATE":
        px,py=w*comp["w"],h*comp["h"]
        if abs(px-py)<=.03*max(px,py):dx=dy=0
        else:
            side=math.hypot(px,py)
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

def validate_trace(trace):
    """Validate a reviewed redraw that replaces one isolated raster/vector motif."""
    expect(type(trace) is dict,"trace 需为重绘对象")
    fields(trace,("reviewed","isolated","hideSource","box","origin","paths","run","stagger",
                  "sourceMode","cutout","cutouts","preserveRest","clearOfProtected"))
    expect(trace.get("reviewed") is True and trace.get("isolated") is True and trace.get("hideSource") is True,
           "重绘前须核对原图并确认目标像素可被安全隔离")
    source_mode=trace.get("sourceMode","layer")
    expect(source_mode in ("layer","cutout"),"trace.sourceMode 只能是 layer 或 cutout")
    if source_mode=="cutout":
        expect(trace.get("preserveRest") is True and trace.get("clearOfProtected") is True,
               "混合图层须确认遮罩只移除目标元素，并避开文字、读数和标识")
        expect(not ("cutout" in trace and "cutouts" in trace),"cutout 和 cutouts 不能同时设置")
        cutouts=[trace["cutout"]] if "cutout" in trace else trace.get("cutouts")
        expect(type(cutouts) is list and 1<=len(cutouts)<=8 and
               all(type(poly) is list and 3<=len(poly)<=48 and
                   all(type(pt) in (list,tuple) and len(pt)==2 and
                       all(type(v) in (int,float) and math.isfinite(v) and 0<=v<=1 for v in pt) for pt in poly)
                   for poly in cutouts),
               "cutout/cutouts 须提供 1–8 个覆盖原目标像素并留少量边距的闭合多边形")
    else:
        expect("cutout" not in trace and "cutouts" not in trace,"sourceMode=layer 不需要 cutout")
    box=trace.get("box",[0,0,1,1])
    expect(type(box) in (list,tuple) and len(box)==4 and
           all(type(v) in (int,float) and math.isfinite(v) for v in box) and
           0<=box[0]<1 and 0<=box[1]<1 and 0<box[2]<=1 and 0<box[3]<=1 and
           box[0]+box[2]<=1.000001 and box[1]+box[3]<=1.000001,
           "trace.box 需准确圈定原图元素，格式为 [x,y,w,h]")
    origin=trace.get("origin",[.5,.5])
    expect(type(origin) in (list,tuple) and len(origin)==2 and
           all(type(v) in (int,float) and math.isfinite(v) and 0<=v<=1 for v in origin),
           "trace.origin 需落在原图元素内")
    paths=trace.get("paths")
    expect(type(paths) is list and 1<=len(paths)<=32,"重绘路径数量需为 1–32")
    color_re=re.compile(r"#[0-9a-fA-F]{6}")
    normalized=[]
    for p in paths:
        expect(type(p) is dict,"trace path 须为对象")
        fields(p,("name","closed","vertices","in","out","stroke","fill","width","cap","dash","animate"))
        vertices=p.get("vertices")
        expect(type(vertices) is list and len(vertices)>=2 and
               all(type(pt) in (list,tuple) and len(pt)==2 and
                   all(type(v) in (int,float) and math.isfinite(v) and 0<=v<=1 for v in pt) for pt in vertices),
               "trace path 须使用原图内归一化顶点")
        expect(type(p.get("closed",False)) is bool,"trace path closed 须为布尔值")
        expect(type(p.get("animate",True)) is bool,"trace path animate 须为布尔值")
        for key in ("in","out"):
            tangent=p.get(key,[])
            expect(type(tangent) is list and (not tangent or len(tangent)==len(vertices)) and
                   all(type(pt) in (list,tuple) and len(pt)==2 and
                       all(type(v) in (int,float) and math.isfinite(v) and -1<=v<=1 for v in pt) for pt in tangent),
                   "trace path 切线需与顶点数量一致")
        expect((type(p.get("stroke")) is str and color_re.fullmatch(p["stroke"]) or
                type(p.get("fill")) is str and color_re.fullmatch(p["fill"])),"原有元素需保留描边或填充颜色")
        if "stroke" in p:
            expect(type(p.get("width")) in (int,float) and .0005<=p["width"]<=.08,"trace 描边宽度无效")
        expect(p.get("cap","round") in ("round","butt","square"),"trace 线帽无效")
        if "fill" in p:expect(type(p["fill"]) is str and color_re.fullmatch(p["fill"]),"trace 填充颜色无效")
        if "dash" in p:
            dash=p["dash"]
            expect(type(dash) is list and 2<=len(dash)<=6 and len(dash)%2==0 and
                   all(type(v) in (int,float) and math.isfinite(v) and .0005<=v<=.25 for v in dash),
                   "trace 虚线需按原图提供成对的线段/间隔长度")
        normalized.append(dict(p,vertices=[list(v) for v in vertices],
                               **{"in":[list(v) for v in p.get("in",[])],
                                  "out":[list(v) for v in p.get("out",[])]}))
    run=trace.get("run","together")
    expect(run in ("together","offset"),"trace.run 只能为 together 或 offset")
    stagger=number(trace.get("stagger",.12),0,.8,"trace.stagger")
    expect(run!="offset" or stagger>0,"offset 模式需使用正的错相量")
    result=dict(reviewed=True,isolated=True,hideSource=True,box=list(box),origin=list(origin),
                paths=normalized,run=run,stagger=stagger,sourceMode=source_mode)
    if source_mode=="cutout":
        if "cutout" in trace:result["cutout"]=[list(p) for p in trace["cutout"]]
        else:result["cutouts"]=[[list(p) for p in poly] for poly in trace["cutouts"]]
        result.update(preserveRest=True,clearOfProtected=True)
    return result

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
        fields(raw,["fx","ids","scope","reason","amp","mode","color","band","edge","blend","halo","frame","trace","surface","family","reviewed",*NUMS])
        ids=raw.get("ids")
        expect(type(ids) is list and ids and all(type(i) is int and i in rows for i in ids) and len(set(ids))==len(ids),"图层 ID 无效或重复")
        if raw.get("fx")=="STATIC":
            fields(raw,("fx","ids","scope","reason"))
            expect(raw.get("scope","area") in ("area","layer"),"静止范围须为 area 或 layer")
            expect("reason" not in raw or type(raw["reason"]) is str and 0<len(raw["reason"].strip())<=240,
                   "静止原因须为 1–240 个字符")
            veto.update(ids)
            if raw.get("scope")!="layer":guard.update(ids)
        else:
            expect("scope" not in raw,"scope 仅用于 STATIC")
            expect("reason" not in raw,"reason 仅用于 STATIC")
    result=[]; used={}
    for raw in ops:
        fx=raw.get("fx")
        expect(type(fx) is str and fx in MODES,"未知动效")
        ids=[i for i in raw["ids"] if i not in veto]
        if not ids: continue
        expect(len(ids)==len(set(ids)),"同一动效内图层 ID 不能重复")
        mode=raw.get("mode",MODES[fx][0])
        expect(mode in MODES[fx],"不支持的动画模式")
        frame=mode in ("frame","rim") or mode=="grow" and "frame" in raw
        path=mode in ("path","dash") or mode=="grow" and not frame
        expect("frame" not in raw or frame,"frame 仅用于矩形框线")
        surface=raw.get("surface")
        expect(surface is None or surface in ("title","highlight","group"),"surface 仅可为 title、highlight 或 group")
        expect(surface is None or (fx=="SWEEP" and mode=="light"),"文字表面扫光仅用于 SWEEP/light")
        channel="frame" if frame else "group" if surface=="group" else "other"
        for i in ids:
            previous=used.get(i)
            if previous is not None:
                row=rows[i]
                expect({previous,channel}=={"frame","group"} and row["k"]=="comp" and
                       row.get("flags")==["shared"],"同层仅允许共享组件同时叠加框线和组级表面扫光")
        family=raw.get("family")
        expect(family is None or family in ("line","surface"),"family 仅可为 line 或 surface")
        expect(family is None or (fx=="SWEEP" and mode in ("light","flow")),"family 仅用于路径/表面扫光")
        if family is None and fx=="SWEEP" and mode in ("light","flow"):
            family="line" if any(rows[i].get("lineCandidate") for i in ids) else "surface"
        defaults=dict(cycles=1,phase=0,stagger=0,width=.105 if mode=="flow" else .17,span=.43 if fx=="SWEEP" else .68,
                      level=.6,dir=1 if fx=="ROTATE" or frame or path else (90 if mode=="drift" else
                          rows[ids[0]].get("sweepDir",0)))
        if frame:defaults.update(width=.085,span=1)
        op={k:number(raw.get(k,v),*NUMS[k],k) for k,v in defaults.items()}
        expect(type(op["cycles"]) is int,"循环次数必须为整数")
        if fx=="ROTATE" or path or frame: expect(op["dir"] in (-1,1),"方向应为 ±1")
        if fx=="SWEEP" or fx=="WAVE" or mode in ("pulse","advance"):
            expect(op["span"]*10/(op["cycles"]*controls["pace"])>=.28-1e-6,"单次通过太短，降低周期或增加 span")
        default,limit=(.012,.04) if mode=="scale" else DEFAULT[fx]
        if mode=="pulse":default,limit=(.38,1)
        if mode=="signal":default,limit=(.54,1)
        if frame:default,limit=(.22 if mode=="rim" else .58,1)
        if mode=="advance":default,limit=(.035,.35)
        if mode=="star":default,limit=(.24,.55)
        if surface=="title":default,limit=(.56,1)
        if surface=="highlight":default,limit=(.60,1)
        if surface=="group":default,limit=(.56,1)
        inferred={rows[i].get("sweepColor") for i in ids if rows[i].get("sweepColor")}
        expect(raw.get("color") is not None or len(inferred)<=1,
               "同组元素原色不同，请按扫光颜色拆分计划或明确指定统一色")
        color=raw.get("color",next(iter(inferred),"#C9F7FF"))
        expect(isinstance(color,str) and re.fullmatch("#[0-9a-fA-F]{6}",color),"光色应为 #RRGGBB")
        op.update(ids=ids,fx=fx,mode=mode,amp=number(raw.get("amp",default),0,limit,"amp"),
                  color=[int(color[j:j+2],16)/255 for j in (1,3,5)]+[1])
        if raw.get("reviewed") is not None:
            expect(type(raw["reviewed"]) is bool,"reviewed 须为布尔值")
            op["reviewed"]=raw["reviewed"]
        if surface: op["surface"]=surface
        if family: op["family"]=family
        if frame:
            rect=raw.get("frame")
            expect(type(rect) is dict,"请确认矩形边界并给出 frame 对象，圆角用 radius")
            fields(rect,("shape","radius","stroke","dual","inset","start","reach","rail","bounds","boundsById"))
            shape=rect.get("shape","rect")
            expect(shape in ("rect","hexagon"),"frame.shape 仅可为 rect 或 hexagon")
            dual=rect.get("dual",False)
            expect(type(dual) is bool and (not dual or mode=="frame"),"双向仅用于 frame 扫光")
            expect(mode=="frame" or not {"start","reach"}.intersection(rect),"起点与行程只用于 frame 光带")
            op["frame"]=dict(shape=shape,radius=number(rect.get("radius",0),0,.5,"radius"),
                             inset=number(rect.get("inset",0),0,.08,"inset"),
                             stroke=number(rect.get("stroke",.003),.0005,.025,"stroke"),dual=dual,
                             start=number(rect.get("start",0),0,1,"start"),reach=number(rect.get("reach",1),.02,1,"reach"))
            if "bounds" in rect:
                fb=rect["bounds"]
                expect(type(fb) in (list,tuple) and len(fb)==4 and
                       all(type(v) in (int,float) and math.isfinite(v) for v in fb) and
                       0<=fb[0]<1 and 0<=fb[1]<1 and 0<fb[2]<=1 and 0<fb[3]<=1 and
                       fb[0]+fb[2]<=1.000001 and fb[1]+fb[3]<=1.000001,
                       "frame.bounds 须为图层内的 [x,y,w,h]")
                op["frame"]["bounds"]=list(fb)
            by_id=rect.get("boundsById")
            if by_id is None:
                by_id={} if "bounds" in rect else {str(i):rows[i]["frameBounds"] for i in ids if rows[i].get("frameBounds")}
            expect(type(by_id) is dict and set(by_id).issubset({str(i) for i in ids}),
                   "frame.boundsById 只能引用当前操作中的图层")
            for fb in by_id.values():
                expect(type(fb) in (list,tuple) and len(fb)==4 and
                       all(type(v) in (int,float) and math.isfinite(v) for v in fb) and
                       0<=fb[0]<1 and 0<=fb[1]<1 and 0<fb[2]<=1 and 0<fb[3]<=1 and
                       fb[0]+fb[2]<=1.000001 and fb[1]+fb[3]<=1.000001,
                       "frame.boundsById 的每个范围须为图层内 [x,y,w,h]")
            if by_id:op["frame"]["boundsById"]={key:list(fb) for key,fb in by_id.items()}
            if "rail" in rect:
                op["frame"].update(rail=rect["rail"],stroke=fit_rail(rect,ids,rows,seq,comp,veto))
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
            trace_raw=raw.get("trace",l.get("waveTrace") if fx=="WAVE" else None)
            expect(not blocked(l,surface=surface,frame=frame,comp=comp,fx=fx,mode=mode,
                               reviewed=raw.get("reviewed") is True,trace=trace_raw),f"已保护 {i} · {l['n']}")
            trace_dash=mode=="dash" and raw.get("trace") is not None
            trace_path=mode=="path" and raw.get("trace") is not None
            expect(not path or l["k"]=="stroke" or (trace_dash or trace_path) and l["k"]=="bitmap",
                   "路径流动用于单笔 Shape，位图路径须先按原稿重绘")
            if trace_dash or trace_path:
                expect(len(ids)==1,"每个独立位图箭头需分别重绘")
                op["trace"]=validate_trace(raw["trace"])
                if trace_dash:
                    expect(any("dash" in p for p in op["trace"]["paths"]),
                           "重绘虚线至少需要一条按原图测量的 Dash 路径")
                else:
                    animated=[p for p in op["trace"]["paths"] if p.get("animate",True)]
                    expect(any(p.get("stroke") and "dash" not in p for p in animated) and
                           all("fill" not in p for p in animated),
                           "重绘箭头路径需要一条连续描边，并可另列静态箭头头")
            else:expect(mode!="dash" or l.get("dash") is True,"虚线流动仅用于带 Dash 图案的 Shape 描边")
            if frame:
                expect(l["k"] in ("shape","bitmap") or l["k"]=="comp" and l.get("flags")==["shared"],
                       "框线巡游需要独立图层或经视觉确认的共享预合成")
                w,h=l["b"][2:]
                expect(min(w*comp["w"],h*comp["h"])>=.01*min(comp["w"],comp["h"]),
                       "框过窄，改用沿线流光")
            expect(mode!="signal" or raw.get("reviewed") is True and
                   (l["k"]=="bitmap" and not l.get("flags") or
                    l["k"]=="comp" and l.get("flags")==["shared"] or
                    l["k"]=="bitmap" and l.get("flags")==["protect"] and l.get("lineCandidate") is True),
                   "signal 仅用于已逐项复核的独立位图或共享组件")
            if mode=="signal" and raw.get("reviewed") is True and l["k"]=="bitmap" and \
                    l.get("flags")==["protect"] and l.get("lineCandidate") is True:
                op["reviewedLine"]=True
            if fx=="WAVE":
                trace=raw.get("trace",l.get("waveTrace"))
                expect(mode=="trace" and trace,
                       "扩散动画只允许重绘视觉确认的原有波纹，并隐藏其原图层")
                expect(l["k"] in ("bitmap","shape"),"波纹重绘只允许位图或形状图层")
                expect(len(ids)==1,"每个原图层必须单独绘制和定位波纹路径")
                op["trace"]=validate_trace(trace)
            x,y,r,b=bounds(l,op,comp)
            if fx in ("FLOAT","ROTATE","WAVE") or mode=="scale":
                expect(x>=-.001 and y>=-.001 and r<=1.001 and b<=1.001, f"{i} 运动可能越出画幅")
            if not surface:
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
        for i in ids: used[i]=channel if i not in used else "combo"
        result.append(op)
    expect(result,"无可执行图层，保留原稿。")
    return dict(v=1,rev=data["rev"],compId=comp["id"],master=controls,ops=result,still=sorted(guard))

def compile_plan(data,spec):
    expect(type(spec) is dict,"页面计划须为对象")
    loop={k:v for k,v in spec.items() if k not in ("responses","coverage")}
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
    layers=data["layers"]
    ops=[];used=set()

    def valid(candidates, make):
        out=[]
        for layer in candidates:
            if layer["id"] in used: continue
            raw=make(layer)
            try: compile_plan(data,{"ops":[raw]})
            except LoopError: continue
            out.append(layer)
        return out

    def add(candidates, make_group):
        candidates=valid(candidates,lambda layer:make_group([layer]))
        if not candidates: return
        raw=make_group(candidates)
        try: compile_plan(data,{"ops":[raw]})
        except LoopError:
            # Keep valid elements even if their combined safety bounds conflict.
            for layer in candidates:
                single=make_group([layer])
                try: compile_plan(data,{"ops":[single]})
                except LoopError: continue
                ops.append(single);used.add(layer["id"])
        else:
            ops.append(raw);used.update(layer["id"] for layer in candidates)

    frames=valid([l for l in layers if (not blocked(l) or is_frame_target(l)) and
                   is_frame_target(l) and not l.get("rotatableCandidate")],
                  lambda l:dict(fx="SWEEP",mode="frame",ids=[l["id"]],
                    frame=dict(radius=l.get("frameRadius",.035),stroke=.003,inset=.002),amp=.56,width=.085,
                    phase=.035,stagger=.085,cycles=1,span=1,color="#C9F7FF"))
    if frames:
        groups={}
        for layer in frames:
            x,y,w,h=layer["b"]
            bucket=(2 if y+h/2>=.5 else 0)+(1 if x+w/2>=.5 else 0)
            radius=round(layer.get("frameRadius",.035),4)
            color=layer.get("sweepColor","#C9F7FF")
            groups.setdefault((bucket,radius,color),[]).append(layer)
        for index,((bucket,radius,color),group) in enumerate(sorted(groups.items())):
            if group:
                phase=(.025+.235*bucket+.035*(index%3))%1
                direction=1 if index%2==0 else -1
                add(group,lambda xs,p=phase,d=direction,r=radius,c=color:dict(fx="SWEEP",mode="frame",ids=[x["id"] for x in xs],
                    frame=dict(radius=r,stroke=.003,inset=.002),amp=.56,width=.085,
                    phase=p,stagger=.075,cycles=1,span=1,dir=d,color=c))

    by_color={}
    for layer in layers:
        if layer["k"]=="stroke" and layer.get("dash") is not True and not blocked(layer):
            by_color.setdefault(layer.get("sweepColor","#B9F6FF"),[]).append(layer)
    for color,group in by_color.items():
        add(group,lambda xs,c=color:dict(fx="SWEEP",mode="path",ids=[x["id"] for x in xs],amp=.62,
                       phase=.08,stagger=.09,cycles=2,span=.82,dir=1,color=c))
    add([l for l in layers if l["k"]=="stroke" and l.get("dash") is True and not blocked(l)],
        lambda xs:dict(fx="SWEEP",mode="dash",ids=[x["id"] for x in xs],amp=.28,
                       phase=.22,stagger=.11,cycles=2,span=1,dir=1,color="#A7E7FF"))

    for orientation in ("horizontal","vertical"):
        lines=[l for l in layers if l.get("lineCandidate") is True and not blocked(l) and
               ((l["b"][2]>=l["b"][3])==(orientation=="horizontal"))]
        color_groups={}
        for layer in lines:color_groups.setdefault(layer.get("sweepColor","#B8F0E8"),[]).append(layer)
        for color,group in color_groups.items():
            add(group,lambda xs,d=0 if orientation=="horizontal" else 90,c=color:dict(
                fx="SWEEP",mode="light",family="line",ids=[x["id"] for x in xs],amp=.54,width=.16,
                phase=.36 if d==0 else .58,stagger=.12,cycles=2,span=.84,dir=d,color=c))

    add([l for l in layers if l.get("waveCandidate") is True and l.get("waveTrace") and
         l["k"] in ("shape","bitmap") and not blocked(l)],
        lambda xs:dict(fx="WAVE",mode="trace",ids=[x["id"] for x in xs],amp=.28,level=.48,
                       phase=.18,stagger=.14,cycles=2,span=.68,trace=xs[0]["waveTrace"]))

    add([l for l in layers if l.get("rotatableCandidate") is True and l["k"] in ("shape","bitmap") and not blocked(l)],
        lambda xs:dict(fx="ROTATE",mode="turn",ids=[x["id"] for x in xs],amp=1,
                       phase=.31,stagger=.17,cycles=1,dir=1))

    add([l for l in layers if surface_allowed(l,"title",data["comp"])],
        lambda xs:dict(fx="SWEEP",mode="light",family="surface",surface="title",ids=[x["id"] for x in xs],amp=.56,
                       width=.2,phase=.27,stagger=.19,cycles=1,span=.72,dir=0))
    add([l for l in layers if HIGHLIGHT_NAME.search(l["n"]) and surface_allowed(l,"highlight")],
        lambda xs:dict(fx="SWEEP",mode="light",family="surface",surface="highlight",ids=[x["id"] for x in xs],amp=.60,
                       width=.22,phase=.61,stagger=.16,cycles=1,span=.68,dir=0))
    glows={}
    for layer in layers:
        if layer.get("glowCandidate") is True and not blocked(layer):
            key=(layer.get("sweepDir",0),layer.get("sweepColor","#C9F7FF"))
            glows.setdefault(key,[]).append(layer)
    for (direction,color),group in glows.items():
            add(group,lambda xs,d=direction,c=color:dict(fx="SWEEP",mode="light",family="surface",ids=[x["id"] for x in xs],amp=.58,
                       width=.32,phase=.43,stagger=.14,cycles=1,span=.82,dir=d,color=c))
    add([l for l in layers if l["k"]=="bitmap" and not blocked(l) and
         not l.get("glowCandidate") and (PHOTO_NAME.search(l["n"]) or l.get("surfaceCandidate") is True)],
        lambda xs:dict(fx="SWEEP",mode="light",family="surface",ids=[x["id"] for x in xs],amp=.55,
                       width=.19,phase=.15,stagger=.18,cycles=1,span=.7,dir=0))

    result=dict(ops=ops)
    result["coverage"]=coverage_report(data,result)
    return result

def motion_candidates(data,layer):
    """Return only machine-verifiable motion families; the element atlas remains authoritative."""
    found=[]
    frame=is_frame_target(layer)
    if frame and not layer.get("rotatableCandidate") and not blocked(layer,frame=True,comp=data["comp"]):found.append("frame")
    if layer["k"]=="stroke" and not blocked(layer,fx="SWEEP",mode="dash" if layer.get("dash") is True else "path"):
        found.append("dash" if layer.get("dash") is True else "path")
    if layer.get("lineCandidate") is True and not blocked(layer):found.append("line")
    if layer.get("signalCandidate") is True and layer["k"] in ("bitmap","comp") and not blocked(
            layer,fx="SWEEP",mode="signal",reviewed=True):found.append("signal")
    if layer.get("glowCandidate") is True and not blocked(layer):found.append("glow")
    if (layer.get("waveCandidate") is True or WAVE_NAME.search(layer["n"])) and layer["k"] in ("shape","bitmap") and not blocked(layer):found.append("wave-trace")
    if layer.get("rotatableCandidate") is True and layer["k"] in ("shape","bitmap") and not blocked(layer):found.append("rotate")
    if surface_allowed(layer,"title",data["comp"]):found.append("title")
    if HIGHLIGHT_NAME.search(layer["n"]) and surface_allowed(layer,"highlight"):found.append("highlight")
    if surface_allowed(layer,"group"):found.append("group")
    if layer["k"]=="bitmap" and not layer.get("flags") and (PHOTO_NAME.search(layer["n"]) or layer.get("surfaceCandidate") is True):
        found.append("surface")
    return list(dict.fromkeys(found))

def coverage_report(data,spec):
    """Summarize recognized targets and expose safe artwork that needs visual classification."""
    planned={}
    frozen={}
    for op_index,op in enumerate(list(spec.get("story",[]))+list(spec.get("ops",[])),1):
        if op.get("fx")=="STATIC":
            for key in op.get("ids",[]):frozen[key]=op.get("reason","").strip()
        else:
            for index,key in enumerate(op.get("ids",[])):
                phase=(op.get("phase",0)+index*op.get("stagger",0))%1
                planned.setdefault(key,[]).append(dict(mode=op.get("mode",op.get("fx","motion")),
                                  family=op.get("family"),phase=round(phase,5),group=f"op-{op_index:02}",
                                  direction=op.get("dir"),at=op.get("at")))
    rows=[]
    for layer in data["layers"]:
        key=layer["id"]
        candidates=motion_candidates(data,layer)
        surface=("title" if "title" in candidates else "highlight" if "highlight" in candidates else
                 "group" if "group" in candidates else None)
        candidate_mode="signal" if "signal" in candidates else "dash" if "dash" in candidates else "path" if "path" in candidates else None
        denied=blocked(layer,surface=surface,frame=is_frame_target(layer),comp=data["comp"],
                       fx="SWEEP" if candidate_mode else None,mode=candidate_mode,
                       reviewed=candidate_mode=="signal")
        if key in frozen:
            state="explicit-static"
        elif key in planned:
            state="animated"
        elif denied:
            state="protected"
        elif candidates:
            state="recognized-unplanned"
        elif layer["k"] in ("shape","bitmap","stroke"):
            state="visual-review"
        else:
            state="out-of-scope"
        reason=frozen.get(key)
        if state=="protected":
            reason=("受保护图层："+",".join(layer.get("flags",[]))) if layer.get("flags") else "文字、数字或标识保持可读"
        elif state=="visual-review":reason="未自动识别，需结合全图和元素索引复核"
        elif state=="recognized-unplanned":reason="已识别候选尚未纳入计划"
        motions=planned.get(key,[])
        rows.append(dict(id=key,name=layer["n"],kind=layer["k"],candidates=candidates,
                         state=state,motion=motions[-1].get("mode") if motions else None,motions=motions,
                         family=motions[-1].get("family") if motions else None,
                         frameRadius=layer.get("frameRadius"),
                         frameBounds=layer.get("frameBounds"),sweepColor=layer.get("sweepColor"),
                         sweepDir=layer.get("sweepDir"),
                         phaseGroup=motions[-1].get("group") if motions else None,
                         phase=motions[-1].get("phase") if motions else None,
                         direction=motions[-1].get("direction") if motions else None,
                         at=motions[-1].get("at") if motions else None,
                         reason=reason or ""))
    counts={state:sum(row["state"]==state for row in rows) for state in
            ("animated","explicit-static","protected","recognized-unplanned","visual-review","out-of-scope")}
    targetable=counts["animated"]+counts["explicit-static"]+counts["recognized-unplanned"]+counts["visual-review"]
    handled=counts["animated"]+counts["explicit-static"]
    return dict(counts=counts,recognized=sum(bool(row["candidates"]) for row in rows),
                recognizedHandled=sum(bool(row["candidates"]) and row["state"] in ("animated","explicit-static") for row in rows),
                targetable=targetable,handled=handled,
                recognizedUnplanned=[row["id"] for row in rows if row["state"]=="recognized-unplanned"],
                visualReview=[row["id"] for row in rows if row["state"]=="visual-review"],
                staticReasonMissing=[key for key,reason in frozen.items() if not reason],
                rows=rows)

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
