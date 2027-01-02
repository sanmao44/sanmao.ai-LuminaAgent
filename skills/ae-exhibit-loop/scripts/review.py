"""Assess rendered pixels locally. Never infer an arrow's intended direction from its layer name."""
from math import cos, sin, radians, floor, ceil
from pathlib import Path
from statistics import median
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageStat
from artwork import picture, font
from plan import bounds, BLOCK

def delta(a,b):
    r,g,blue=ImageChops.difference(a,b).split()
    return ImageChops.lighter(blue,ImageChops.lighter(r,g))

def box(region,size):
    x,y,r,b=region; w,h=size
    return max(0,floor(x*w)),max(0,floor(y*h)),min(w,ceil(r*w)),min(h,ceil(b*h))

def overlaps(a,b):
    return a[0]<b[2] and a[1]<b[3] and a[2]>b[0] and a[3]>b[1]

def extent(areas):
    return tuple(fn(b[i] for b in areas) for i,fn in enumerate((min,min,max,max)))

def sample_regions(layer,op,comp,size,outer):
    # An outline has an empty interior. A node moving there must not count as a moving outline.
    if not op.get("frame"):return [outer]
    f=op["frame"];x,y,w,h=layer["b"]
    margin=(f["inset"]+f["stroke"]*1.3+f["radius"]*.31)*min(w*comp["w"],h*comp["h"])
    margin+=op.get("halo",0)*min(comp["w"],comp["h"])*2
    dx=margin/comp["w"]+1/size[0];dy=margin/comp["h"]+1/size[1]
    a,b,r,s=outer
    if w<=2*dx or h<=2*dy:return [outer]
    x0,y0,x1,y1=box((x+dx,y+dy,x+w-dx,y+h-dy),size)
    return [q for q in [(a,b,r,y0),(a,y1,r,s),(a,y0,x0,y1),(x1,y0,r,y1)] if q[0]<q[2] and q[1]<q[3]]

def mass(im):
    return ImageStat.Stat(im).sum[0]

def pixels(im):
    hist=im.histogram()
    return sum(hist[6:]),max(k for k,x in enumerate(hist) if x)

def visible(measure):
    count,peak=measure
    return count>=2 and peak>=9

def neutral_references(quiet,baseline):
    return baseline if baseline is not None else ([quiet[0]]*len(quiet) if quiet else [])

def intentionally_swept_text_ids(plan):
    allowed=set()
    for op in plan.get("ops",[]):
        if op.get("fx")=="SWEEP" and op.get("mode")=="light" and op.get("surface") in ("title","highlight"):
            allowed.update(op.get("ids",[]))
    return allowed-set(plan.get("still",[]))

def centre(im,b):
    # Mean intensity is proportional to summed energy along the collapsed axis.
    im=im.crop(b).point([0 if n<5 else n for n in range(256)]).convert("F")
    def mid(column):
        vals=list(column.get_flattened_data() if hasattr(column,"get_flattened_data") else column.getdata())
        return sum((i+.5)*x for i,x in enumerate(vals))/max(1,sum(vals))
    return b[0]+mid(im.resize((im.width,1),Image.Resampling.BOX)),b[1]+mid(im.resize((1,im.height),Image.Resampling.BOX))

def focus_sheet(steps,images,changes,times,file,ref):
    if not steps:return
    cell=354; height=126
    sheet=Image.new("RGB",(cell*3+16,height*len(steps)+10),"#0E151F")
    pen=ImageDraw.Draw(sheet)
    def thumb(src,rect,x,y):
        img=src.crop(rect)
        s=min((cell-8)/img.width,(height-31)/img.height,6)
        img=img.resize((max(1,round(img.width*s)),max(1,round(img.height*s))),Image.Resampling.LANCZOS)
        sheet.paste(img,(x+(cell-img.width)//2,y+23+(height-28-img.height)//2))
    for row,(op,indices,region,zones) in enumerate(steps):
        y=6+row*height
        x0,y0,x1,y1=region; w,h=ref.size
        pad=round(max(6,min(w,h)*.024))
        rect=(max(0,x0-pad),max(0,y0-pad),min(w,x1+pad),min(h,y1+pad))
        a,b=indices[0],indices[-1]
        for col,k in enumerate((a,b)):
            x=8+cell*col
            original=a==b and not col
            heading=op.get("cue",op["mode"])
            num=op.get("cueNo",op["step"])
            prefix=f"{num:02}" if op.get("at") else "循环"
            label=(f'{prefix}  {heading[:13]}    ' if not col else '')+("原稿" if original else f'{times[k]:.2f} s')
            pen.text((x+4,y+2),label,font=font(14),fill="#BBDEEA")
            crop=rect
            if (op["mode"] in ("signal","advance") or op.get("frame")) and (x1-x0>cell or y1-y0>height-31):
                area=max(zones,key=lambda z:mass(changes[k].crop(z))) if op.get("frame") else region
                cx,cy=centre(changes[k],area)
                crop=(max(0,round(cx)-136),max(0,round(cy)-38),min(w,round(cx)+136),min(h,round(cy)+38))
            thumb(ref if original else images[k],crop,x,y)
        pen.text((cell*2+12,y+2),"变化增强   先青 / 后橙" if a!=b else "相对原稿的变化增强",font=font(13),fill="#90B1C5")
        def isolate(k):
            img=changes[k]
            if op.get("frame"):
                edge=Image.new("L",img.size)
                for z in zones:edge.paste(img.crop(z),z)
                img=edge
            return img.point(lambda n:min(255,n*4))
        first,last=map(isolate,(a,b))
        if op["mode"]=="signal" or op.get("frame"):
            first,last=[im.filter(ImageFilter.MaxFilter(3)) for im in (first,last)]
        thumb(Image.merge("RGB",(last,ImageChops.lighter(first,last.point(lambda n:n*.57)),first)),rect,cell*2+8,y)
        pen.line((8,y+height-1,cell*3+8,y+height-1),fill="#263747")
    sheet.save(file)

def scan_sequence(reel,ref,total_frames,reel_frame_ids,sample_frame_ids,paths,problems,notes,observe=None):
    if (len(reel)!=len(reel_frame_ids) or len(set(reel))!=len(reel) or
            len(set(reel_frame_ids))!=len(reel_frame_ids) or
            any(type(frame) is not int or frame<0 or frame>=total_frames for frame in reel_frame_ids) or
            any(a>=b for a,b in zip(reel_frame_ids,reel_frame_ids[1:])) or
            reel_frame_ids[:2]!=[0,1] or reel_frame_ids[-2:]!=[total_frames-2,total_frames-1] or
            len(sample_frame_ids)!=len(paths)):
        raise ValueError("整轮预览缺少循环边界帧、样本时间无序或引用重复")
    positions={frame:i for i,frame in enumerate(reel_frame_ids)}
    if any(frame not in positions or reel[positions[frame]]!=path
           for frame,path in zip(sample_frame_ids,paths)):
        raise ValueError("整轮预览引用的计划取样帧不符")
    combined=Image.new("L",ref.size)
    steps=[];first=previous=None
    for k,path in enumerate(reel):
        im=picture(path)
        if im.size!=ref.size:raise ValueError("整轮检查时画面尺寸变化")
        if first is None:first=im
        else:steps.append(mass(delta(previous,im)))
        previous=im
        diff=delta(ref,im)
        if observe:observe(k,diff)
        combined=ImageChops.lighter(combined,diff)
    steps.append(mass(delta(previous,first)))
    if not max(steps):problems.append("全程画面静止")
    spikes=[]
    for i,v in enumerate(steps):
        baseline=median(steps[(i+j)%len(steps)] for j in (-3,-2,-1,1,2,3))
        if v>max(8*baseline,.03*ref.width*ref.height):spikes.append((i+1)%expected)
    if spikes:notes.append("亮度或位置突变，请检查帧 "+",".join(map(str,spikes[:8])))
    return combined

def evaluate(rec,data,plan,directory,inspected=None):
    ref=picture(rec["reference"]); size=ref.size
    images=[picture(p) for p in rec["frames"]]
    times=rec["times"]
    if len(images)!=len(times) or len(images)<4 or any(im.size!=size for im in images):
        raise ValueError("抽帧尺寸或数量不一致")
    changes=[delta(im,ref) for im in images]
    faults=[]; hints=[]; summary=[]; focus=[]
    if "muted" in rec:
        quiet=rec["muted"]
        static=neutral_references(quiet,rec.get("baseline"))
        if not quiet or len(quiet)!=len(rec["muteTimes"]) or len(static)!=len(quiet):
            raise ValueError("总控归零检查缺帧")
        for t,off,base in zip(rec["muteTimes"],quiet,static):
            a,b=picture(off),picture(base)
            if a.size!=size or b.size!=size or visible(pixels(delta(a,b))):
                faults.append(f"总强度归零后仍有可见差异，检查 {t:.2f} 秒")
                break
    if inspected:
        before,now=picture(inspected),picture(rec["view"])
        if before.size!=now.size or visible(pixels(delta(before,now))):
            faults.append("读稿后画面已被修改，请重新查看原稿和图层")
    clips=rec.get("responses",[])
    if len(clips)!=len(plan.get("responses",[])):faults.append("交互配套合成数量不符")
    for clip in clips:
        levels=[]
        for path in clip["frames"]:
            with Image.open(path) as rim:
                levels.append(rim.convert("RGBA").getchannel("A").getextrema()[1])
        start,mid,end_alpha=levels
        if start>1 or mid<2 or (end_alpha>1 if clip["mode"]=="tap" else end_alpha<mid):
            faults.append("检查触发片段的起始、峰值或结束状态 "+clip["name"])
    rows={l['id']:l for l in data["layers"]}
    fps=data["comp"]["fps"]; end=round(10*fps)
    frame_ids=[round(t*fps) for t in times]
    if frame_ids[:2]!=[0,1] or frame_ids[-2:]!=[end-2,end-1] or rec["framesTotal"]!=end:
        faults.append("首尾帧或时长不符")
    wraps=[mass(delta(images[i],images[j])) for i,j in [(-1,0),(0,1),(-2,-1)]]
    if wraps[0]>4*max(wraps[1:])+96:faults.append("跨循环的跳变量高于接缝两侧，请核实")
    if not any(visible(pixels(delta(im,images[0]))) for im in images[1:]):
        faults.append("未见明确动态，请检查遮挡、对比度和取样时刻")
    ops=plan["ops"]
    targets=[[box(bounds(rows[i],op,data["comp"]),size) for i in op["ids"]] for op in ops]
    zones=[[sample_regions(rows[i],op,data["comp"],size,b) for i,b in zip(op["ids"],targets[j])] for j,op in enumerate(ops)]
    def during(op,t):
        return "at" not in op or op["at"][0]<t<op["at"][1]
    def mixed(index,b,t):
        return any(j!=index and during(other,t) and any(overlaps(b,r) for regions in zones[j] for r in regions) for j,other in enumerate(ops))
    records={j:dict(seen=set(),candidates=[],outside=False,obscured=False) for j,op in enumerate(ops) if op.get("step")}
    def observe(k,diff):
        t=times[k]
        for j,record in records.items():
            op=ops[j];strength=0
            for key,areas in zip(op["ids"],zones[j]):
                for b in areas:
                    if b[2]<=b[0] or b[3]<=b[1]:continue
                    hit=pixels(diff.crop(b))
                    if not visible(hit):continue
                    if mixed(j,b,t):
                        if during(op,t):record["obscured"]=True
                        continue
                    if during(op,t):
                        record["seen"].add(key);strength+=hit[0]*hit[1]
                    else:record["outside"]=True
            if strength:record["candidates"].append((k,strength))
    if "reel" in rec:
        reel_frame_ids=rec.get("reelFrames",list(range(end)))
        times=[i/fps for i in reel_frame_ids]
        total=scan_sequence(rec["reel"],ref,end,reel_frame_ids,frame_ids,rec["frames"],faults,hints,observe)
        images={};changes={}
    else:
        total=Image.new('L',size)
        for k,im in enumerate(changes):
            observe(k,im)
            total=ImageChops.lighter(total,im)
    protected=[]
    allowed_text_sweeps=intentionally_swept_text_ids(plan)
    for i,l in rows.items():
        if i in allowed_text_sweeps:continue
        if i not in plan.get("still",[]) and l["k"]!="text" and "protect" not in l.get("flags",[]) and not BLOCK.search(l['n']):continue
        x,y,w,h=l['b']; b=box((x,y,x+w,y+h),size)
        if b[2]<=b[0] or b[3]<=b[1]:continue
        if visible(pixels(total.crop(b))):protected.append(i)
    if protected:
        alerts=faults if set(protected).intersection(plan.get("still",[])) else hints
        alerts.append("保护区有像素变化，检查透明空隙或遮挡 "+",".join(map(str,protected[:8])))
    for j,record in records.items():
        op=ops[j]
        label="主线 "+str(op["step"])+" · "
        rects=targets[j]; region=extent(rects)
        if any(b[2]<=b[0] or b[3]<=b[1] for b in rects):
            faults.append(label+"目标超出预览区域");continue
        seen=record["seen"];candidates=record["candidates"]
        missing=[i for i in op["ids"] if i not in seen]
        if missing:
            issue="未独立确认图层 "+",".join(map(str,missing[:8]))
            if record["obscured"] or ("reel" not in rec and len(times)>=32) or "at" not in op:hints.append(label+issue)
            else:faults.append(label+issue+"，检查遮挡、留白或对比度")
        if record["outside"]:faults.append(label+"指定时段外有变化")
        row=dict(step=op["step"],seen=len(seen),total=len(rects))
        if candidates:
            if "reel" in rec:
                row["visibleFrames"]=len(candidates)
                peak=max(x[1] for x in candidates)
                candidates=[x for x in candidates if x[1]>=.22*peak]
            if op["fx"]=="SWEEP" or op["mode"]=="advance":
                indices=[candidates[0][0],candidates[-1][0]]
                if "reel" in rec and len(candidates)>=6:
                    third=len(candidates)//3
                    indices=[max(group,key=lambda x:x[1])[0] for group in (candidates[:third],candidates[-third:])]
            else:
                peak=max(candidates,key=lambda v:v[1])[0]
                indices=[peak,candidates[-1][0]]
            if "reel" in rec and (len(focus)<10 or op["mode"] in ("signal","advance")):
                for idx in indices:
                    if idx not in images:
                        images[idx]=picture(rec["reel"][idx])
                        changes[idx]=delta(images[idx],ref)
            if op["mode"] in ("signal","advance") and op.get("at"):
                a,b=indices
                if any(mixed(j,region,times[k]) for k in indices):
                    hints.append(label+"并行动作区域重叠，需看局部复核方向")
                elif a==b:hints.append(label+"仅一帧可见，需复核走向")
                else:
                    u,v=centre(changes[a],region); x,y=centre(changes[b],region)
                    angle=radians(op["dir"])
                    step=(x-u)*cos(angle)+(y-v)*sin(angle)
                    row["along"]=round(step,1)
                    if step<-1:faults.append(label+"亮带或箭头实际逆向")
                    elif step<1:hints.append(label+"沿线位移太小，需放大检查")
            if len(focus)<10:focus.append((op,indices,region,[r for areas in zones[j] for r in areas]))
        summary.append(row)
    if focus:focus_sheet(focus,images,changes,times,Path(directory)/"focus.png",ref)
    hints.extend(data.get("warnings",[]))
    return dict(status="repair" if faults else "review" if hints else "pass",problems=faults,notes=hints,steps=summary,
                seam=[round(n/255,1) for n in wraps],protected=protected,framesChecked=len(rec.get("reel",rec["frames"])))
