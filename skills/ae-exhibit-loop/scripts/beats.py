"""Required cues are compiled first. Decoration can never displace a required cue."""
from bridge import LoopError
from plan import expect,fields,master,number

def sequence(data,spec,compile_one):
    fields(spec,("v","compId","rev","master","story","ops"))
    core={k:v for k,v in spec.items() if k not in ("story","ops")}
    main,extras=spec["story"],spec.get("ops",[])
    expect(type(main) is list and 0<len(main)<=100 and type(extras) is list and len(extras)<=100,"主线或装饰列表无效")
    fps=data["comp"]["fps"]
    sliders=master({"pace":1,**master(core.get("master",{}))})
    frozen=set();guard=set();reserved=set();events=[]; intervals=[]; notes=[]; use={}
    for r in main:
        expect(type(r) is dict,"主线步骤须为对象")
        if r.get("fx")=="STATIC":
            fields(r,("fx","ids","scope","reason"))
            expect(r.get("scope","area") in ("area","layer"),"静止范围须为 area 或 layer")
            expect("reason" not in r or type(r["reason"]) is str and 0<len(r["reason"].strip())<=240,
                   "静止原因须为 1–240 个字符")
            ids=r.get("ids")
            expect(type(ids) is list and ids and all(type(i) is int and any(i==l['id'] for l in data["layers"]) for i in ids),"静止层标识有误")
            frozen.update(ids)
            if r.get("scope")!="layer":guard.update(ids)
    def prepare(entry):
        expect(type(entry) is dict,"每个动作须为对象")
        raw=entry.copy()
        cue=raw.pop("cue",None)
        if cue is not None:
            expect(isinstance(cue,str) and cue.strip() and len(cue)<=24 and cue.isprintable() and "at" in raw,
                   "时间标记应为 1–24 个可读字符，并指定 at")
        ids=raw.get("ids")
        expect(isinstance(ids,list) and ids and all(type(i) is int for i in ids),"请指定有效的目标图层")
        expect(not frozen.intersection(ids),"动作涉及用户指定静止的图层")
        if "at" in raw:
            at=raw.pop("at")
            expect(type(at) is list and len(at)==2,"at 为起止秒数")
            a,b=(number(x,0,10,"at") for x in at)
            expect(b-a>=.28-1e-6,"动作窗口过短")
            expect(sliders["pace"]==1 and not {"phase","span","stagger","cycles"}.intersection(raw),
                   "已指定秒数，不能再叠加相位、周期或错峰")
            expect(raw.get("fx") in ("SWEEP","WAVE") or raw.get("mode") in ("pulse","advance"),"定时动作用 SWEEP、WAVE、BREATHE / pulse 或 FLOAT / advance")
            a,b=(round(int(t*fps+.5)/fps,6) for t in (a,b))
            expect(b-a>=.28-1e-6,"取整到帧后动作窗口过短")
            raw.update(phase=a/10,span=round((b-a)/10,7))
        else:a,b=0,10
        compiled=compile_one(data,dict(core,ops=[raw]+([dict(fx="STATIC",ids=list(guard))] if guard else [])))
        op=compiled["ops"][0]
        if "at" in entry:
            op["at"]=[a,b]
            if cue:op["cue"]=cue.strip()
        control={"SWEEP":"light","BREATHE":"breath","WAVE":"wave","FLOAT":"float"}.get(op["fx"])
        expect(op["amp"]>0 and sliders.get("power",100)>0 and sliders.get(control,100)>0 and
               (op["fx"]!="WAVE" or op["level"]>0),"指定动作被强度设为零")
        return op,(a,b)
    last=-1
    cue_number=0
    for entry in main:
        if entry.get("fx")=="STATIC":continue
        ix=len(events)+1
        op,window=prepare(entry)
        a,b=window
        expect(a>=last,"主线请按起始时间排序")
        last=a
        overlay=op["mode"] in ("signal","pulse","path","trace","frame","grow")
        for i in op["ids"]:
            expect(i not in frozen,f"主线指定的 {i} 同时要求静止，请核实")
            for start,end,other in use.get(i,()):
                expect(overlay and other and a>=end,f"图层 {i} 动作重叠或需要改动同一原属性")
            use.setdefault(i,[]).append((a,b,overlay))
        reserved.update(op["ids"])
        if "rail" in op.get("frame",{}):reserved.add(op["frame"]["rail"])
        intervals.append(window)
        if op.get("cue"):
            cue_number+=1
            op["cueNo"]=cue_number
        op["step"]=ix
        events.append(op)
    for ix,entry in enumerate(extras,1):
        try:
            op,(a,b)=prepare(entry)
            expect(not (frozen|reserved).intersection(op["ids"]),"主线已占用或用户指定静止")
            rail=op.get("frame",{}).get("rail")
            expect(rail not in frozen|reserved,"原边线已用于主线或用户指定静止")
            expect(all(a>=end or b<=start for start,end in intervals),"与主线时段冲突")
            expect(not events or (op["level"] if op["fx"]=="WAVE" else op["amp"])<=.45,
                   "辅助光效过强")
            reserved.update(op["ids"]);intervals.append((a,b))
            if rail is not None:reserved.add(rail)
            events.append(op)
        except LoopError as err:
            notes.append(f"略去装饰 {ix} · {err}")
    expect(events,"没有可动目标，保留静稿")
    return dict(v=1,compId=data["comp"]["id"],rev=data["rev"],master=sliders,story=True,ops=events,skipped=notes,
                still=sorted(guard))
