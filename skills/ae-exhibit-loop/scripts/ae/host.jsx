#target aftereffects
(function(job){
    // A launched process must identify itself and prove it owns an empty project.
    var own=job.mode!=="active", busy=false, started=false;
    if (own && ($.getenv("AE_EXHIBIT_SESSION")!==job.token ||
        (app.project && (app.project.file || app.project.numItems)))) return;
    function quote(s) {
        return '"'+String(s).replace(/["\\\x00-\x1f\u2028\u2029]/g,function(c){
            return "\\u"+("0000"+c.charCodeAt(0).toString(16)).slice(-4);
        })+'"';
    }
    function encode(obj) {
        if (obj===null || typeof obj==="undefined") return "null";
        if (typeof obj==="string") return quote(obj);
        if (typeof obj==="number") return isFinite(obj)?String(obj):"null";
        if (typeof obj==="boolean") return String(obj);
        var out=[], name;
        if (obj instanceof Array) {
            for (var i=0;i<obj.length;i++) out.push(encode(obj[i]));
            return "["+out.join(",")+"]";
        }
        for (name in obj) if (obj.hasOwnProperty(name)) out.push(quote(name)+":"+encode(obj[name]));
        return "{"+out.join(",")+"}";
    }
    function receipt(obj,path) {
        obj.run=job.token;
        var f=new File(path || job.reply);
        if (f.exists) throw Error("任务回执已存在");
        f.encoding="UTF-8";
        if (!f.open("w")) throw Error("AE 无法写入结果");
        try { f.write(encode(obj)); } finally { f.close(); }
    }
    function acceptPreview(result) {
        receipt(result,job.gate);
        var accept=new File(job.gate+".accept"), hold=new File(job.gate+".hold");
        for (var i=0;i<(job.fullCheck?2400:350);i++) {
            if (hold.exists) return false;
            if (accept.exists) return true;
            $.sleep(80);
        }
        throw Error("等待本地抽帧检查超时，未保存工程");
    }
    function saveFresh(name) {
        var dest=new File(name);
        if (dest.exists) throw Error("目标已存在，已阻止覆盖");
        app.project.save(dest);
        if (!dest.exists || !app.project.file || app.project.file.fsName!==dest.fsName) throw Error("工程保存未完成");
    }
    function sourceRoot(itemId, expected) {
        var p=app.project, roots=[], named=[], selected=null, i;
        if (!own && !job.imported && !expected) {
            selected=p.activeItem;
            if (!compLike(selected) || (itemId && selected.id!==itemId)) throw Error("请先激活原合成并保持选择。");
            return selected;
        }
        for (i=1;i<=p.numItems;i++) {
            var x=p.item(i);
            if (compLike(x)) {
                if (itemId && x.id===itemId) selected=x;
                if (x.name===expected) named.push(x);
                if (!x.usedIn.length) roots.push(x);
            }
        }
        if (itemId && selected) return selected;
        if (!itemId && expected && named.length===1) return named[0];
        if (!itemId && !expected && roots.length===1) return roots[0];
        var choices=[];
        for (i=0;i<Math.min(roots.length,15);i++) choices.push(roots[i].name);
        throw Error("未唯一确定合成，请用 --comp 指定。候选 "+choices.join(" / "));
    }
    function importLayered(file,fps) {
        var o=new ImportOptions(file);
        if (!o.canImportAs(ImportAsType.COMP_CROPPED_LAYERS)) throw Error("无法保留图层大小，请使用分层 RGB PSD。");
        o.sequence=false;
        o.importAs=ImportAsType.COMP_CROPPED_LAYERS;
        var root=app.project.importFile(o);
        if (!compLike(root) || root.numLayers===0) throw Error("未导入到分层合成。");
        var seen={};
        function setup(c,depth) {
            if (depth>16) throw Error("PSD 嵌套过深");
            if (seen["$"+c.id]) return;
            seen["$"+c.id]=1;
            c.frameRate=fps; c.duration=10; c.workAreaStart=0; c.workAreaDuration=10; c.time=0;
            for (var i=1;i<=c.numLayers;i++) {
                var layer=c.layer(i), lock=layer.locked;
                if (compLike(layer.source)) setup(layer.source,depth+1);
                try { if (lock) layer.locked=false; layer.outPoint=10; }
                finally { if (lock) layer.locked=true; }
            }
        }
        setup(root,0);
        return root;
    }
    var canRecycle=own, pressureIndex=0, releases=0;
    function checkMemory(t) {
        if (!job.memory) return;
        var key=job.memory+pressureIndex;
        if (!(new File(key+".low")).exists) return;
        var ready=new File(key+".ok");
        if (!ready.exists && canRecycle) {
            // Only an isolated project or the fresh PSD session that owns these previews.
            app.purge(PurgeTarget.IMAGE_CACHES);
            releases++;
        }
        for (var wait=0;wait<60;wait++) {
            if (ready.exists) { pressureIndex++;return; }
            $.sleep(100);
        }
        throw Error("逐帧检查到 "+t+" 秒时可用内存不足，已停止取帧，未保存副本。");
    }
    function preview(c,times,base,sz) {
        if (times.length>32) {
            var chunks=[];
            for (var from=0;from<times.length;from+=32)
                chunks=chunks.concat(preview(c,times.slice(from,from+32),base+"-part"+from,sz));
            return chunks;
        }
        var scale=Math.min(1,sz/Math.max(c.width,c.height)), proxy=null, files=[], i;
        try {
            if (scale<1) {
                proxy=app.project.items.addComp("临时检查 "+job.token,Math.max(4,Math.round(c.width*scale)),
                    Math.max(4,Math.round(c.height*scale)),c.pixelAspect,c.duration,c.frameRate);
                var l=proxy.layers.add(c);
                l.property("ADBE Transform Group").property("ADBE Scale").setValue([scale*100,scale*100]);
            }
            var target=proxy || c;
            for (i=0;i<times.length;i++) {
                checkMemory(times[i]);
                var file=new File(base+"-"+i+".png");
                if (file.exists) throw Error("已有同名预览");
                target.saveFrameToPng(times[i],file);
                var ok=false;
                for (var tries=0;tries<400;tries++) {
                    $.sleep(35);
                    var read=new File(file.fsName);
                    if (!read.exists || read.length<20) continue;
                    if (read.open("r")) {
                        try { read.encoding="BINARY";read.seek(read.length-8,0); ok=read.read(4)==="IEND"; } finally { read.close(); }
                    }
                    if (ok) break;
                }
                if (!ok) throw Error("预览写入超时，时刻 "+times[i]+" 秒，请检查 AE 是否有内存提示。");
                files.push(file.fsName);
            }
        } finally { if (proxy) proxy.remove(); }
        return files;
    }
function checkNeutral(root,source,result,animated) {
        var power=parade(ownedMaster(root)).property(globalControls[0][1]).property(1);
        var original=power.value, samples=[], seen={}, i;
        function sample(t) {
            var frame=Math.max(0,Math.min(result.framesTotal-1,Math.round(t/root.frameDuration)));
            if (!seen[frame]) { seen[frame]=true;samples.push(frame*root.frameDuration); }
        }
        for (i=0;i<job.plan.ops.length && samples.length<10;i++) {
            var op=job.plan.ops[i];
            if (op.at) sample(op.at[0]+(op.at[1]-op.at[0])*(op.mode==="pulse"?.32:.45));
        }
        if (samples.length<3) {sample(.8);sample(4.25);sample(7.6);}
        result.muteTimes=samples;
        if (animated) result.baseline=preview(source,samples,job.images+"-baseline",1024);
        try {
            power.setValue(0);
            result.muted=preview(root,samples,job.images+"-muted",1024);
        } finally {power.setValue(original);}
        if (Math.abs(power.value-original)>.00001) throw Error("总控恢复失败，未保存副本。");
    }
    function openInput() {
        if (!own && !job.psd) return sourceRoot(job.compId,job.comp);
        var f=new File(job.source);
        if (!f.exists) throw Error("源文件已移动");
        if (job.psd) {
            if (!app.project) app.newProject();
            return importLayered(f,job.fps);
        }
        if (!app.open(f) || !app.project.file || app.project.file.fsName!==f.fsName) throw Error("无法打开指定工程。");
        return sourceRoot(job.compId,job.comp);
    }
    /* @inspect */
    /* @clock */
    /* @controls */
    /* @atlas */
    /* @signal */
    /* @frame */
    /* @motion */
    /* @responses */
    /* @revision */
    function main() {
        var result=null, scan, i, fresh=false;
        if (!own) {
            if (app.project.renderQueue.rendering) throw Error("请在渲染结束后操作。");
            if (job.projectPath!==undefined && job.projectPath!==(app.project.file?app.project.file.fsName:""))
                throw Error("工程路径已变，须重新读稿。");
            fresh=!app.project.file && app.project.numItems===0 && !app.project.dirty;
            if (job.psd && !fresh && !job.add) throw Error("当前工程已有内容，改用 @active 或明确指定 --add。");
            app.beginUndoGroup("展厅胶片 · "+(job.action==="inspect"?"读稿":"生成副本"));
            busy=true;
        }
        var source=openInput();
        if (!own && job.imported && job.imported!==source.comment && job.action==="apply") throw Error("已切换工程或源合成。");
        if (job.action==="inspect") {
            scan=inspectComp(source,job.text);
            result={data:scan.data};
            result.projectPath=app.project.file?app.project.file.fsName:"";
            result.frames=preview(source,[0],job.images,1440);
            result.tiles=elementSheets(scan);
            if (own && job.psd) saveFresh(job.staging);
            if (!own && job.psd) {
                source.comment="EXHIBIT SOURCE "+job.token;
                result.imported=source.comment;
                result.fresh=fresh;
                result.count=app.project.numItems;
                source.openInViewer();
            }
        } else if (job.action==="verify") {
            result=verifySaved(source);
            if (!own && job.comp) showResult(source);
        } else {
            var made, before=app.project.numItems;
            var maySave=!own && job.imported && job.dest && !app.project.file && job.count===before;
            canRecycle=own || (job.freshSession && job.imported && job.imported===source.comment &&
                !app.project.file && job.count===before && app.project.renderQueue.numItems===0);
            if (job.action==="tune") made=revise(source,job.settings);
            else {
                scan=inspectComp(source,job.text);
                if (scan.data.rev!==job.plan.rev || scan.data.comp.id!==job.plan.compId)
                    throw Error("合成已变化，须重新读稿。");
                made=animate(source,scan,job.plan);
            }
            result=made.report;
            if (job.plan && job.plan.responses) result.responses=responseClips(made.root,scan,job.plan.responses);
            if (job.gate) {
                result.view=preview(source,[0],job.images+"-view",1440)[0];
                result.reference=preview(source,[0],job.images+"-ref",1024)[0];
                result.expressions=verifySaved(made.root).expressions;
            }
            result.times=sampleTimes(made.root,job.plan);
            if (job.fullCheck) {
                checkNeutral(made.root,source,result,scan.data.warnings.length>0);
                var sequence=[],sequenceIndex={},sequenceFrames=fullSequenceFrames(made.root,job.plan),frameId;
                result.reelFrames=sequenceFrames;
                for (i=0;i<sequenceFrames.length;i++) {
                    sequenceIndex["$"+sequenceFrames[i]]=i;
                    sequence.push(sequenceFrames[i]*made.root.frameDuration);
                }
                result.reel=preview(made.root,sequence,job.images,1024);
                result.previewReleases=releases;
                result.frames=[];
                for (i=0;i<result.times.length;i++) {
                    frameId=Math.round(result.times[i]/made.root.frameDuration);
                    if (typeof sequenceIndex["$"+frameId]==="undefined") throw Error("整轮预览未包含计划验收帧 "+frameId);
                    result.frames.push(result.reel[sequenceIndex["$"+frameId]]);
                }
            } else result.frames=preview(made.root,result.times,job.images,1024);
            if (job.gate && (!acceptPreview(result) || job.trial)) {
                rollback();created=[];
                result.discarded=true;
                result.added=0;result.ae=app.version;result.ok=true;
                return result;
            }
            result.added=app.project.numItems-before;
            if (own) { saveFresh(job.dest); result.saved=app.project.file.fsName; }
            else {
                showResult(made.root);
                if (maySave || job.saveVersion) {
                    app.endUndoGroup();busy=false;
                    saveFresh(job.dest);result.saved=app.project.file.fsName;
                }
            }
        }
        result.ae=app.version;
        result.ok=true;
        return result;
    }
    try {
        if (!app.preferences.getPrefAsLong("Main Pref Section","Pref_SCRIPTING_FILE_NETWORK_SECURITY")) {
            if (own) app.exitCode=31;
            return;
        }
        if (own) { app.beginSuppressDialogs(); started=true; }
        receipt(main());
        if (own) app.exitCode=0;
    } catch (err) {
        if (!own && busy) rollback();
        try { receipt({ok:false,line:err.line,error:err.message || String(err)}); } catch (writeFailed) {}
        if (own) app.exitCode=32;
    } finally {
        if (busy) app.endUndoGroup();
        if (own) {
            if (started) app.endSuppressDialogs(false);
            if (app.project && $.getenv("AE_EXHIBIT_SESSION")===job.token) app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
            app.exitAfterLaunchAndEval=true;
        }
    }
})(/* @payload */);
