"""Local dispatcher for the ae-exhibit-loop skill. No model/API/network requests."""
import argparse
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import hashlib
import re
from bridge import LoopError,load,save,launch,find_ae,require_memory
from artwork import type_names,numbered,proof
from visual import element_cards
from review import evaluate
from plan import blocked,compile_plan,suggest,reuse,master,expect,coverage_report,visible_candidate

def fingerprint(p):
    with p.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()

def local(s):
    p=Path(s).expanduser().resolve()
    expect(not str(p).startswith("\\\\"),"只处理本地文件")
    return p

def make_folder(parent,name):
    parent.mkdir(exist_ok=True,parents=True)
    for n in range(1,10000):
        path=parent/f"{name}_AUTO_v{n}"
        try: path.mkdir();return path
        except FileExistsError:continue
    raise LoopError("没有可用的输出版本号")

def session():
    root=Path(os.environ.get("LOCALAPPDATA",Path.home()))/"Codex"/"ae-exhibit-loop"
    root.mkdir(exist_ok=True,parents=True)
    return Path(tempfile.mkdtemp(prefix="run-",dir=root))

def emit(**data):print(json.dumps(data,ensure_ascii=False,separators=(",",":")),flush=True)

def coverage_digest(coverage):
    return dict(counts=coverage["counts"],recognized=coverage["recognized"],
                recognizedHandled=coverage["recognizedHandled"],targetable=coverage["targetable"],
                handled=coverage["handled"],recognizedUnplannedCount=len(coverage["recognizedUnplanned"]),
                recognizedUnplannedSample=coverage["recognizedUnplanned"][:24],
                visualReviewCount=len(coverage["visualReview"]),visualReviewSample=coverage["visualReview"][:24],
                staticReasonMissingCount=len(coverage["staticReasonMissing"]),
                staticReasonMissingSample=coverage["staticReasonMissing"][:24])

def inspection_timeout(asset_bytes,psd):
    if asset_bytes>=512*1024*1024:return 900
    return 300 if psd else 180

def apply_timeout(asset_bytes,layer_count,target_count,full_check):
    if full_check:return 1200
    if asset_bytes>=512*1024*1024:return 900
    return min(900,max(180,120+3*layer_count+2*target_count))

def inspect(args):
    active=args.input=="@active"
    expect(not (active and args.isolated),"当前合成直接使用已打开的 AE")
    src=None if active else local(args.input)
    batch=bool(src and src.is_dir())
    sources=sorted(p for p in src.iterdir() if p.suffix.lower()==".psd" and p.is_file() and not p.is_symlink()) if batch else [src]
    expect(0<len(sources)<=100,"请指定 1–100 个分层 PSD")
    if not active:
        expect(all(p.is_file() and p.suffix.lower() in (".psd",".aep") for p in sources),"请输入分层 PSD、目录或已保存的 AEP。")
        if src.suffix.lower()==".aep":expect(args.isolated,"已打开工程用 @active。单独读磁盘工程需 --isolated。")
    # Refuse unsafe sessions before creating output folders or copying large PSDs.
    find_ae(active)
    if active:
        require_memory({"assetBytes":0})
    else:
        for source in sources:
            require_memory({"assetBytes":source.stat().st_size if source.suffix.lower()==".psd" else 0})
    work=session()
    emit(session=str(work),count=len(sources))
    fresh_batch=False
    for i,p in enumerate(sources,1):
        item=work/str(i);item.mkdir()
        psd=bool(p and p.suffix.lower()==".psd")
        target=None; typed=[]
        if p:
            typed=type_names(p) if psd else []
            target=make_folder(local(args.out) if args.out else p.parent/"AE 动效",p.stem)
            if psd:
                art=target/"素材";art.mkdir()
                cp=art/p.name
                with p.open('rb') as inp,cp.open('xb') as dest:shutil.copyfileobj(inp,dest,1024*1024)
                p=cp
        mode="isolated" if args.isolated else "active"
        staging=item/"source.aep"
        conf=dict(mode=mode,psd=psd,source=p.as_posix() if p else "",text=typed,
                  staging=staging.as_posix(),fps=args.fps,comp=args.comp,compId=None,
                  assetBytes=p.stat().st_size if p else 0,add=args.add or (batch and i>1))
        rec=launch(item,dict(conf,action="inspect"),
                   timeout=inspection_timeout(p.stat().st_size if p else 0,psd))
        d=rec["data"]
        cards=element_cards(d,rec["tiles"],item)
        save(item/"layers.json",d)
        conf.update(compId=d['comp']['id'],psd=False,imported=rec.get("imported"),count=rec.get("count"))
        if mode=="active":conf["projectPath"]=rec["projectPath"]
        if psd and args.isolated:conf["source"]=staging.as_posix()
        meta=dict(conf=conf,dest=None,asset=str(p) if p else "",digest=fingerprint(p) if p else "",
                  ref=rec["frames"][0],fresh=rec.get("fresh",False))
        if target and (args.isolated or rec.get("fresh") and len(sources)==1):
            meta["dest"]=(target/(target.name+".aep")).as_posix()
        if batch and len(sources)>1 and not args.isolated:
            if i==1:fresh_batch=rec.get("fresh",False)
            if i==len(sources) and fresh_batch:
                meta["dest"]=(target.parent/(target.name+"-合辑.aep")).as_posix()
        save(item/"job.json",meta)
        choices=[l for l in d['layers'] if visible_candidate(l)]
        proposal=suggest(d)
        save(item/"proposal.json",proposal)
        save(item/"coverage.json",proposal["coverage"])
        short=sorted(choices,key=lambda l: not any(l['id'] in op["ids"] for op in proposal["ops"]))[:32]
        numbered(meta["ref"],short,item/"map.png")
        emit(page=i,comp=d["comp"],view=meta["ref"],elements=cards,
             available=len(choices),coverage=coverage_digest(proposal["coverage"]),warnings=d["warnings"])
    return work

def sibling(current):
    p=local(current)
    expect(p.suffix.lower()==".aep" and p.is_file(),"请使用已保存的 AEP 源工程来另存版本")
    stem=re.sub(r"_AUTO_v\d+$","",p.stem,flags=re.I)
    for i in range(1,10000):
        candidate=p.with_name(f"{stem}_AUTO_v{i}.aep")
        if not candidate.exists():return candidate.as_posix()
    raise LoopError("没有可用的另存版本号")

def apply(args):
    root=local(args.input)
    expected=Path(os.environ.get("LOCALAPPDATA",Path.home()))/"Codex"/"ae-exhibit-loop"
    expect(root.parent==expected.resolve() and root.name.startswith("run-"),"请使用 inspect 返回的任务目录")
    pages=sorted([x for x in root.iterdir() if x.name.isdigit() and x.is_dir()],key=lambda x:int(x.name))
    expect(pages,"找不到任务")
    selectors=sum((bool(args.plan),bool(args.draft),bool(args.auto)))
    expect(selectors==1,"请选择一次自动全画面编排 --auto、指定计划 --plan 或本地规则草稿 --draft")
    expect(not args.save_version or len(pages)==1 and not args.trial and not args.draft,
           "另存新版本用于单个当前工程，不能与试做或草稿混用")
    choices=load(local(args.plan)) if args.plan else {}
    expect(type(choices) is dict and (choices or args.draft or args.auto) and set(choices)<=set(x.name for x in pages),"按页编号提供计划")
    prepared={};queue=[]
    for page in pages:
        if choices and page.name not in choices: continue
        d,job=load(page/"layers.json"),load(page/"job.json")
        raw=choices.get(page.name) if choices else load(page/"proposal.json")
        if isinstance(raw,dict) and set(raw)=={"reuse"}:
            source=prepared.get(str(raw["reuse"]))
            expect(source,"先指定作为模板的前一页")
            raw=reuse(source[0],d,source[1])
        prepared[page.name]=(d,raw)
        plan=compile_plan(d,raw)
        coverage=coverage_report(d,raw)
        if plan.get("skipped"):emit(page=page.name,skipped=plan["skipped"])
        emit(page=page.name,coverage=coverage_digest(coverage))
        conf=job["conf"]
        conf["freshSession"]=bool(job.get("fresh"))
        if job["asset"]:
            asset=local(job["asset"])
            expect(fingerprint(asset)==job["digest"],"素材已更新，需重新读稿")
            conf["assetBytes"]=asset.stat().st_size
        if args.revision:expect(conf["mode"]=="active","副本返修仅用于当前工程")
        dest=None if args.revision or args.trial else job["dest"]
        if args.save_version:
            expect(conf["mode"]=="active" and conf.get("projectPath") and not job["asset"],"仅已保存的当前工程可另存版本")
            dest=sibling(conf["projectPath"])
        intended=job["dest"] if args.trial else dest
        if intended:
            version=re.fullmatch(re.escape(d["comp"]["n"])+r"_AUTO_v([1-9]\d{0,3})",Path(intended).stem,re.I)
            if version:conf["firstVersion"]=int(version.group(1))
        if dest: expect(not local(dest).exists(),"已有成品，请用 tune 或重新读稿生成新版本。")
        queue.append((page,conf,plan,dest,d,job["ref"],coverage))
    extra=0; held=[]
    for page,conf,plan,dest,d,ref,coverage in queue:
        if dest and conf["mode"]=="active" and not args.save_version:
            if len(queue)!=len(pages) or held: dest=None
            else: conf["count"]+=extra
        attempt=Path(tempfile.mkdtemp(dir=page,prefix="edit-"))
        save(attempt/"animation_plan.json",plan)
        save(attempt/"coverage.json",coverage)
        audit={}
        def review(snapshot):
            audit.update(evaluate(snapshot,d,plan,attempt,ref))
            audit["coverage"]=coverage
            if args.auto and audit["status"]!="repair":
                audit["status"]="review"
                audit["notes"].append("规则自动提案未做视觉语义复核，不能据此确认全画面覆盖。")
            if audit["status"]!="repair" and (coverage["recognizedUnplanned"] or coverage["visualReview"] or coverage["staticReasonMissing"]):
                audit["status"]="review"
                audit["notes"].append("全局覆盖表仍有候选或静止理由需要确认，查看 coverage.json 和全画面元素图。")
            save(attempt/"inspection.json",audit)
            return audit["status"]!="repair"
        target_count=sum(len(op["ids"]) for op in plan["ops"])
        timeout=apply_timeout(conf.get("assetBytes",0),len(d["layers"]),target_count,args.full_check)
        rec=launch(attempt,dict(conf,action="apply",plan=plan,dest=dest,saveVersion=args.save_version,
                                trial=args.trial,fullCheck=args.full_check),timeout=timeout,review=review)
        if audit["status"]=="repair":held.append(page.name)
        extra+=rec.get("added",0)
        output(attempt,rec,page.name,dest,audit)
    if held:raise LoopError("以下页面未通过检查，已撤回本次制作的副本，请根据检查结果修订 "+",".join(held))

def quick(args):
    """Apply a deterministic proposal and report targets needing visual review."""
    work=inspect(args)
    args.input=str(work)
    args.plan=None
    args.draft=False
    args.auto=True
    apply(args)

def output(folder,rec,page,dest,audit=None):
    save(folder/"result.json",rec)
    img=folder/"review.png"
    qa=proof(rec,img)
    saved=rec.get("saved")
    if saved:expect(local(saved)==local(dest) and Path(saved).stat().st_size>32,"工程未写入预期路径")
    if audit:
        qa.update(status=audit["status"],steps=len(audit["steps"]),issues=(audit["problems"]+audit["notes"])[:6])
        if audit.get("coverage"):
            c=audit["coverage"]
            qa["coverage"]={"recognized":c["recognized"],"recognizedHandled":c["recognizedHandled"],
                            "targetable":c["targetable"],"handled":c["handled"],
                            "recognizedUnplanned":len(c["recognizedUnplanned"]),"visualReview":len(c["visualReview"]),
                            "staticReasonMissing":len(c["staticReasonMissing"])}
        if (folder/"focus.png").exists():qa["focus"]=str(folder/"focus.png")
        if rec.get("responses"):qa["responses"]=[c["name"] for c in rec["responses"]]
        if audit.get("framesChecked"):qa["framesChecked"]=audit["framesChecked"]
        if rec.get("previewReleases"):qa["previewReleases"]=rec["previewReleases"]
        if rec.get("muted"):qa["staticChecks"]=len(rec["muted"])
    emit(page=page,comp=rec["comp"],aep=saved or ("临时副本已撤回" if rec.get("discarded") else "AE 内已生成，原工程尚未保存"),sheet=str(img),checks=qa,
         frames=rec["framesTotal"],changes=len(rec.get("items",[])),ae=rec["ae"])

def other(args):
    live=args.input=="@active"
    expect(live!=args.isolated,"指定磁盘 AEP 时用 --isolated，当前合成用 @active。")
    src=None if live else local(args.input)
    if src:expect(src.is_file() and src.suffix.lower()==".aep","需要 AEP 文件")
    settings=master(json.loads(args.set))
    if args.action=="tune":expect(settings,"请指定调整参数")
    dest=None
    if not live and args.action=="tune":
        dest=(make_folder(local(args.out) if args.out else src.parent,src.stem+"-调整")/"调整.aep").as_posix()
    work=session()
    rec=launch(work,dict(action=args.action,mode="active" if live else "isolated",comp=args.comp,compId=None,
        source=src.as_posix() if src else "",settings=settings,dest=dest))
    if args.action=="verify":emit(verified=rec["comp"],expressions=rec["expressions"],frames=rec["framesTotal"])
    else:output(work,rec,1,dest)

if __name__=="__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    parser=argparse.ArgumentParser()
    parser.add_argument("action",choices=["inspect","apply","quick","verify","tune"])
    parser.add_argument("input")
    parser.add_argument("--out");parser.add_argument("--comp",default="")
    parser.add_argument("--fps",type=int,choices=[24,25,30,50,60],default=25)
    parser.add_argument("--add",action="store_true")
    parser.add_argument("--revision",action="store_true")
    parser.add_argument("--draft",action="store_true")
    parser.add_argument("--auto",action="store_true",help="按层名、几何和图像特征应用规则提案，并报告待视觉复核项")
    parser.add_argument("--trial",action="store_true")
    parser.add_argument("--full-check",action="store_true")
    parser.add_argument("--save-version",action="store_true")
    parser.add_argument("--isolated",action="store_true")
    parser.add_argument("--plan");parser.add_argument("--set",default="{}")
    args=parser.parse_args()
    try:
        if args.action=="inspect":inspect(args)
        elif args.action=="apply":apply(args)
        elif args.action=="quick":quick(args)
        else:other(args)
    except (LoopError,OSError,ValueError,TypeError,KeyError,RuntimeError) as exc:
        emit(error=str(exc));sys.exit(2)
