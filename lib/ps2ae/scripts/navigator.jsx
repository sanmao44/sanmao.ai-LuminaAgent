#target aftereffects
// Standalone ScriptUI palette or dockable panel. No writes to the project:
// only open viewers and select existing layers, never edit their switches.
(function (host) {
    // [a,b,c,d,x,y] maps a layer's 2D source coordinates into the root comp.
    function mul(m,n) {
        return [m[0]*n[0]+m[2]*n[1], m[1]*n[0]+m[3]*n[1],
                m[0]*n[2]+m[2]*n[3], m[1]*n[2]+m[3]*n[3],
                m[0]*n[4]+m[2]*n[5]+m[4], m[1]*n[4]+m[3]*n[5]+m[5]];
    }
    function transform(layer, t, cache) {
        var id = layer.id;
        if (cache[id]) return cache[id];
        // AE 2024 imports PSD groups with Collapse Transformations enabled.
        // Their 2D children still use the accumulated parent transforms.
        if (layer.threeDLayer) return null;
        var g = layer.property('ADBE Transform Group');
        function read(key) { return g.property(key).valueAtTime(t, false); }
        var a = read('ADBE Anchor Point'), p = read('ADBE Position'), s = read('ADBE Scale');
        var theta = read('ADBE Rotate Z')*Math.PI/180, c = Math.cos(theta), h = Math.sin(theta);
        var m = [c*s[0]/100, h*s[0]/100, -h*s[1]/100, c*s[1]/100, 0, 0];
        m[4] = p[0]-m[0]*a[0]-m[2]*a[1]; m[5] = p[1]-m[1]*a[0]-m[3]*a[1];
        if (layer.parent) {
            var parent = transform(layer.parent,t,cache);
            if (!parent) return null;
            m = mul(parent,m);
        }
        cache[id] = m;
        return m;
    }
    function bounds(m, r, clip) {
        var l = Infinity, u = Infinity, b = -Infinity, right = -Infinity;
        for (var k=0; k<4; k++) {
            var x = r.left+(k%2)*r.width, y = r.top+(k>1 ? r.height : 0);
            var px = x*m[0]+y*m[2]+m[4], py = x*m[1]+y*m[3]+m[5];
            l = Math.min(l,px); u = Math.min(u,py); right = Math.max(right,px); b = Math.max(b,py);
        }
        l = Math.max(l,clip[0]); u = Math.max(u,clip[1]);
        right = Math.min(right,clip[2]); b = Math.min(b,clip[3]);
        return right>l && b>u ? [l,u,right,b] : null;
    }
    function index(root) {
        var items = [], blocks = {}, limit = 20000, skipped = 0;
        // Reused precomps repeat all layer IDs and block codes. Resolve within
        // the closest actual instance, not by name or a global code lookup.
        function key(parent, code) { return (parent ? parent.order : 'root')+code; }
        function blockFor(row) {
            if (row.group) return row;
            if (row.code) {
                var ancestor=row.parent;
                while (true) {
                    if (ancestor && ancestor.code===row.code) return ancestor;
                    var k=key(ancestor,row.code);
                    if (blocks.hasOwnProperty(k)) return blocks[k] || row.parent;
                    if (!ancestor) break;
                    ancestor=ancestor.parent;
                }
            }
            return row.parent;
        }
        function walk(comp, parent, outer, clip, time, depth) {
            if (depth>100 || items.length>=limit) { skipped++; return; }
            var cache = {}, solo = false, i, count = comp.numLayers;
            for (i=1; i<=count; i++) if (comp.layer(i).solo) { solo=true; break; }
            for (i=1; i<=count; i++) {
                if (items.length>=limit) { skipped++; break; }
                try {
                    var layer=comp.layer(i), name=layer.name, source=layer.source;
                    var group=source instanceof CompItem, tag=/^#\d{2,}(?= )/.exec(name);
                    var hidden=(parent && parent.hidden) || !layer.enabled || (solo && !layer.solo) ||
                        time<Math.min(layer.inPoint,layer.outPoint) || time>=Math.max(layer.inPoint,layer.outPoint);
                    var text=layer instanceof TextLayer || (parent && (parent.text || parent.name==='文字'));
                    var item={layer:layer, id:layer.id, owner:comp.id, parent:parent, name:name, order:items.length,
                        path:parent ? (parent.path ? parent.path+' / ' : '')+parent.name : '', code:tag ? tag[0] : '',
                        group:group, text:!!text, hidden:!!hidden, locked:layer.locked, box:null};
                    items.push(item);
                    if (group && item.code) {
                        var blockKey=key(parent,item.code);
                        blocks[blockKey]=blocks.hasOwnProperty(blockKey) ? false : item;
                    }
                    var m=null;
                    if (outer && clip && !layer.nullLayer && !layer.adjustmentLayer) try {
                        var local=transform(layer,time,cache);
                        if (local) {
                            m=mul(outer,local);
                            var rect=source ? {left:0,top:0,width:layer.width,height:layer.height} : layer.sourceRectAtTime(time,false);
                            item.box=bounds(m,rect,clip);
                        }
                    } catch (unsupported) { /* Non-2D layers remain searchable. */ }
                    if (group) {
                        var localTime=layer.timeRemapEnabled ? layer.property('ADBE Time Remapping').valueAtTime(time,false) :
                            (time-layer.startTime)*100/layer.stretch;
                        // A collapsed comp does not clip its contents at its own edges.
                        walk(source,item,m,layer.collapseTransformation ? clip : item.box,localTime,depth+1);
                    }
                } catch (unsupportedLayer) { skipped++; }
            }
        }
        walk(root,null,[1,0,0,1,0,0],[0,0,root.width,root.height],root.time,0);
        // AE often imports folders as full-frame precomps. For picking, use
        // their actual contents instead, not an invisible screen-sized hit box.
        for (var j=items.length-1;j>=0;j--) {
            var a=items[j], box=a.box, up=a.parent;
            if (a.group && a.content) box=a.box=a.content;
            if (up && box && (!a.hidden || up.hidden)) {
                var u=up.content;
                up.content=u ? [Math.min(u[0],box[0]),Math.min(u[1],box[1]),
                    Math.max(u[2],box[2]),Math.max(u[3],box[3])] : box;
            }
        }
        for (var i=0;i<items.length;i++) {
            var row=items[i];
            row.block=blockFor(row);
            row.search=(row.name+' '+row.path+' '+(row.block ? row.block.name : '')).toLowerCase();
        }
        return {items:items,skipped:skipped};
    }
    function filter(items, query, mode, hidden, hit, scope) {
        var words=query.toLowerCase().split(/\s+/), results=[];
        for (var i=0;i<items.length;i++) {
            var r=items[i];
            if (scope) {
                var ancestor=r;
                while (ancestor && ancestor.order!==scope.order) ancestor=ancestor.parent;
                if (!ancestor && (!r.block || r.block.order!==scope.order)) continue;
            }
            if ((!hidden && r.hidden) || (mode===1 && !r.group) || (mode===2 && (r.group || !r.text)) ||
                (mode===3 && (r.group || r.text))) continue;
            var matches=true;
            for (var j=0;j<words.length;j++) if (words[j] && r.search.indexOf(words[j])<0) { matches=false; break; }
            if (!matches) continue;
            if (hit) {
                var b=r.box;
                if (!b) continue;
                var distance=Math.max(0,b[0]-hit.x,hit.x-b[2],b[1]-hit.y,hit.y-b[3]);
                if (distance>hit.pad) continue;
                r.area=(b[2]-b[0])*(b[3]-b[1]);
                r.near=distance>0 ? 1 : 0;
            }
            results.push(r);
        }
        if (hit) results.sort(function (a,b) {
            return a.group-b.group || a.near-b.near || a.area-b.area || a.order-b.order;
        });
        return results;
    }
    // AE's timeline selection refers to a layer in a source comp, not a
    // particular use of that comp. Return every instance rather than guessing.
    function fromTimeline(items, comp) {
        if (!(comp instanceof CompItem)) throw Error('先在时间线选择图层');
        var chosen=comp.selectedLayers, ids={}, found=[], i;
        if (!chosen.length) throw Error('先在时间线选择图层');
        for (i=0;i<chosen.length;i++) ids[chosen[i].id]=true;
        for (i=0;i<items.length;i++) {
            var r=items[i];
            if (r.owner===comp.id && ids[r.id]) found.push(r);
        }
        if (!found.length) throw Error('所选层不在当前总览中，请先读取对应总合成');
        return found;
    }
    // One transform for pixels, outlines, hit testing and pointer gestures.
    // Keep the focus in composition units so resizing cannot accumulate drift.
    var maxZoom=32;
    function clamp(n,lo,hi) { return Math.max(lo,Math.min(hi,n)); }
    function view(width,height,w,h,focus) {
        w=Math.max(1,w); h=Math.max(1,h);
        var z=focus ? clamp(focus.zoom || 4,1,maxZoom) : 1;
        var k=Math.min(w/width,h/height)*z;
        function origin(size,span,point) {
            var gap=size-span*k;
            // On a letterboxed axis the whole image stays inside the panel.
            return 2+(z===1 ? gap/2 : clamp(size/2-point*k,Math.min(0,gap),Math.max(0,gap)));
        }
        return {k:k,x:origin(w,width,focus && focus.x),y:origin(h,height,focus && focus.y),
            w:w,h:h,zoom:z,cx:2+w/2,cy:2+h/2};
    }
    function zoomAt(v,x,y,zoom) {
        var z=clamp(zoom,1,maxZoom);
        if (z<1.000001) return null;
        var k=v.k*z/v.zoom;
        return {zoom:z,x:(x-v.x)/v.k+(v.cx-x)/k,y:(y-v.y)/v.k+(v.cy-y)/k};
    }
    function pan(v,dx,dy) {
        return v.zoom===1 ? null : {zoom:v.zoom,x:(v.cx-v.x-dx)/v.k,y:(v.cy-v.y-dy)/v.k};
    }
    function focusBox(v,b) {
        var z=0.8*Math.min(v.w/(b[2]-b[0]),v.h/(b[3]-b[1]))*v.zoom/v.k;
        return z<=1 ? null : {zoom:Math.min(maxZoom,z),x:(b[0]+b[2])/2,y:(b[1]+b[3])/2};
    }
    function select(row, matches) {
        if (!row) throw Error('先在列表中选择部件');
        // Never resolve by layer index/name: the user may reorder the timeline
        // or switch projects while the palette stays open.
        var comp=null, targets=[], seen={}, i;
        try {
            comp=row.layer.containingComp;
            if (row.owner!==comp.id || row.id!==row.layer.id) throw Error();
        } catch (stale) { throw Error('合成已变更，请重新读取'); }
        for (i=0;i<matches.length;i++) {
            var r=matches[i];
            if (r.owner!==row.owner || seen[r.id]) continue;
            try {
                if (r.layer.id===r.id && r.layer.containingComp.id===row.owner && !r.layer.locked) {
                    targets.push(r.layer); seen[r.id]=true;
                }
            } catch (deleted) { /* skip stale entries */ }
        }
        if (!targets.length) throw Error('图层已锁定或移除，请检查并刷新');
        comp.openInViewer();
        var previous=comp.selectedLayers;
        for (i=0;i<previous.length;i++) previous[i].selected=false;
        var total=0;
        for (i=0;i<targets.length;i++) try { targets[i].selected=true; if (targets[i].selected) total++; } catch (skip) {}
        if (!total) {
            for (i=0;i<previous.length;i++) try { previous[i].selected=true; } catch (ignore) {}
            throw Error('无法选择，已尝试恢复原选择');
        }
        return total;
    }
    // Node tests exercise exactly the same traversal, geometry and selection.
    if (typeof app==='undefined') return {index:index,filter:filter,select:select,frame:frame,fromTimeline:fromTimeline,view:view,zoomAt:zoomAt,pan:pan,focusBox:focusBox};

    // Preview is opt-in. Wait for the PNG end marker; saveFrameToPng starts
    // asynchronously and a partial image is unsafe to hand to ScriptUI.
    function frame(comp, done) {
        if (comp.width*comp.height>24000000) throw Error('画幅过大，使用线框定位');
        if (!app.preferences.getPrefAsLong('Main Pref Section','Pref_SCRIPTING_FILE_NETWORK_SECURITY'))
            throw Error('无法写临时预览，仍可用线框与搜索');
        var key='ps2aePreview_'+new Date().getTime()+'_'+Math.floor(Math.random()*1e8);
        var file=new File(Folder.temp.fsName+'/'+key+'.png'), attempts=0;
        if (file.exists) throw Error('临时文件重名，请重试');
        // AE may defer rendering until the current script has returned. Yield
        // to its UI thread; never sleep in a button handler or block timeline use.
        function finish(img,reason) {
            delete $.global[key];
            try { if (file.exists) file.remove(); } catch (busy) {}
            try { done(img,reason); } catch (closed) {}
        }
        function next() { app.scheduleTask('$.global.'+key+'()',200,false); }
        $.global[key]=function () {
            try {
                // ExtendScript can cache a partial length while AE is writing.
                // Reopen by path each tick, or a large PNG may never look complete.
                file=new File(file.fsName);
                var len=file.length, ready=false;
                if (len>32 && file.open('r')) {
                    try {
                        file.encoding='BINARY'; file.seek(len-8,0);
                        ready=file.read(4)==='IEND';
                    } finally { file.close(); }
                }
                if (ready) {
                    var img=ScriptUI.newImage(file);
                    if (img.size[0]>0) { finish(img,''); return; }
                }
                if (++attempts<75) next();
                else finish(null,'未取到画面，仍可用线框与搜索');
            } catch (e) { finish(null,'预览不可用，仍可用线框与搜索'); }
        };
        try { comp.saveFrameToPng(comp.time,file); next(); }
        catch (e) { finish(null,'无法读取当前帧，仍可用线框与搜索'); }
    }
    function buildUI() {
        var docked=host instanceof Panel;
        var win=docked ? host : new Window('palette','PS2AE  ·  图层导航',undefined,{resizeable:true});
        win.orientation='column'; win.alignChildren=['fill','top']; win.spacing=6; win.margins=10;
        function line() {
            var g=win.add('group'); g.spacing=5; g.alignChildren=['fill','center']; return g;
        }
        function button(g,label,tip) {
            var b=g.add('button',undefined,label); b.helpTip=tip; b.minimumSize.width=56; return b;
        }
        var top=line(), load=button(top,'读取当前','锁定当前总合成。进入子合成后仍可跨层查找。');
        var follow=button(top,'从所选找','反查时间线所选层，显示所属板块和关联文字。多选或复用时列出所有对应位置。');
        var refresh=button(top,'刷新','更新原总合成的图层、时间与开关');
        var back=button(top,'回总览','重新打开刚才读取的总合成');
        var header=line(), title=header.add('statictext',undefined,'请先打开 PSD 总合成',{truncate:'middle'});
        title.preferredSize.width=208; title.minimumSize.width=70;
        function compact(label,tip,size) {
            var b=button(header,label,tip); b.minimumSize.width=size; b.preferredSize.width=size;
            b.alignment=['right','center']; return b;
        }
        var minus=compact('−','缩小预览',30), fit=compact('全图 1×','相对全图的倍率。点击恢复全图，不清除选择。',84);
        var plus=compact('+','放大预览',30);
        // AE 24.6 does not forward wheel events to a Panel. A custom-drawn
        // Slider receives native wheel deltas; cancel its normal mouse scrubbing.
        var canvas=win.add('slider',undefined,50,0,100);
        canvas.preferredSize=[376,244]; canvas.minimumSize=[240,105]; canvas.alignment=['fill','fill'];
        canvas.helpTip='滚轮缩放 · 按住左键拖动画面 · 单击找部件，重复点轮选。高亮框为近似边界。';
        var tools=line(), capture=button(tools,'取当前帧','读取总合成当前帧并保留查看位置。默认用线框，无需写文件。');
        var zoom=button(tools,'聚焦所选','将当前部件居中并放大到合适大小。');
        var reset=button(tools,'清除定位','取消点选范围，保留当前视野和关键词。');
        var off=tools.add('checkbox',undefined,'含隐藏'); off.alignment=['right','center'];
        var scopes=win.add('dropdownlist',undefined,['全部板块']); scopes.selection=0;
        scopes.preferredSize.width=300; scopes.helpTip='只看此板块及其关联文字。勾选含隐藏可查看关闭的版本。';
        var find=line(), mode=find.add('dropdownlist',undefined,['全部','板块','文字','图形']);
        mode.selection=0; mode.alignment=['left','center']; mode.preferredSize.width=74;
        var query=find.add('edittext',undefined,''); query.preferredSize.width=160;
        query.helpTip='输入图层名、#编号、所在合成名或多个关键词，用空格分开。回车跳转。';
        var clear=button(find,'清空','清空搜索词、类型和位置'); clear.alignment=['right','center'];clear.preferredSize.width=56;
        var status=win.add('statictext',undefined,'点击上方画面，或输入名称 / 板块编号',{truncate:'end'});
        status.preferredSize.width=300;
        var actions=line(), jump=button(actions,'定位图层','双击列表项也可打开所在合成并选中部件');
        var block=button(actions,'选板块','优先按编号找到关联板块。没有编号则选上级预合成。');
        var batch=button(actions,'批量选择','仅选择同一时间线内的匹配层，跳过锁定项');
        var list=win.add('listbox',undefined,[],{multiselect:false});
        list.alignment=['fill','fill']; list.preferredSize=[376,176]; list.minimumSize=[230,76];
        list.helpTip='双击跳转并选中。搜索路径包括所在的各级预合成。';
        var path=win.add('statictext',undefined,' ',{truncate:'middle'});path.preferredSize.width=300;
        var root=null, rows=[], matches=[], hit=null, image=null, skipped=0, changing=false;
        var width=1,height=1, showMax=300, groups=[], epoch=0, focus=null, related=null;
        var drag=null, pointer=null, wheelValue=50, painting=false;
        function resetZoom() { focus=null; drag=null; pointer=null; }
        function syncZoom() {
            var z=focus ? focus.zoom : 1;
            fit.text='全图 '+(Math.round(z*10)/10)+'×';
            fit.enabled=!!root; minus.enabled=z>1; plus.enabled=!!root && z<maxZoom;
        }
        function message(s) { status.text=s; status.helpTip=s; }
        function run(fn) { try { fn(); } catch(e) { message(e.message || String(e)); } }
        function current() { return list.selection ? matches[list.selection.index] : null; }
        function viewport() {
            return view(width,height,canvas.size[0]-4,canvas.size[1]-4,focus);
        }
        canvas.onDraw=function () {
            var g=this.graphics, v=viewport(), k=v.k;
            g.newPath();g.rectPath(0,0,v.w+4,v.h+4);
            g.fillPath(g.newBrush(g.BrushType.SOLID_COLOR,[0.14,0.14,0.14,1]));
            if (!root) return;
            function stroke(b,pen) {
                if (v.x+b[2]*k<0 || v.y+b[3]*k<0 || v.x+b[0]*k>v.w+4 || v.y+b[1]*k>v.h+4) return;
                g.newPath(); g.rectPath(v.x+b[0]*k,v.y+b[1]*k,Math.max(2,(b[2]-b[0])*k),Math.max(2,(b[3]-b[1])*k));
                g.strokePath(pen);
            }
            var edge=g.newPen(g.PenType.SOLID_COLOR,[0.48,0.51,0.56,1],1);
            var active=g.newPen(g.PenType.SOLID_COLOR,[1,0.72,0.14,1],2);
            g.newPath();g.rectPath(v.x,v.y,k*width,k*height);
            g.fillPath(g.newBrush(g.BrushType.SOLID_COLOR,[0.10,0.12,0.15,1]));
            if (image) g.drawImage(image,v.x,v.y,k*width,k*height);
            else {
                var textPen=g.newPen(g.PenType.SOLID_COLOR,[0.37,0.82,0.91,1],1);
                for (var i=0;i<rows.length && i<3000;i++) {
                    var r=rows[i];
                    if (!r.group && r.box && (!r.hidden || off.value)) stroke(r.box,r.text ? textPen : edge);
                }
            }
            // Outline each member (including lifted captions) instead of a
            // single rectangle across otherwise unrelated neighbours.
            var selected=current();
            if (related || (scopes.selection && scopes.selection.index>0) || query.text) {
                var groupPen=g.newPen(g.PenType.SOLID_COLOR,[0.12,0.86,0.94,1],1);
                for (var n=0;n<matches.length && n<showMax;n++) {
                    var part=matches[n];
                    if (!part.group && part.box) stroke(part.box,groupPen);
                }
            }
            if (selected && selected.box) stroke(selected.box,active);
            if (hit) {
                g.newPath();g.ellipsePath(v.x+hit.x*k-4,v.y+hit.y*k-4,8,8);g.strokePath(active);
            }
        };
        function redraw() {
            // Invalidate without hiding the control: hiding it drops mouse capture.
            painting=true;
            try { wheelValue=wheelValue===50 ? 49 : 50; canvas.value=wheelValue; }
            finally { painting=false; }
        }
        function setFocus(next) { focus=next; syncZoom(); redraw(); }
        function details() {
            if (changing) return;
            var row=current();
            jump.enabled=!!(row && !row.locked); block.enabled=!!(row && row.block && !row.block.locked);
            zoom.enabled=!!(row && row.box); syncZoom();
            var count=0, seen={};
            if (row) for (var i=0;i<matches.length;i++) {
                var r=matches[i];
                if (r.owner===row.owner && !r.locked && !seen[r.id]) { seen[r.id]=true; count++; }
            }
            batch.enabled=count>1 && matches.length<=showMax;
            batch.text=count>1 ? '同合成选 '+count+' 项' : '同合成多选';
            path.text=row ? ((row.path ? row.path+' / ' : '')+row.name) : ' ';
            path.helpTip=path.text; redraw();
        }
        function render(preferred) {
            if (changing) return;
            var scope=scopes.selection ? groups[scopes.selection.index-1] : null;
            matches=filter(related || rows,query.text,mode.selection ? mode.selection.index : 0,off.value,hit,scope);
            var picked=0;
            if (preferred) for (var n=0;n<matches.length;n++) if (matches[n]===preferred) {
                if (n>=showMax) { matches.splice(n,1); matches.unshift(preferred); }
                else picked=n;
                break;
            }
            changing=true;
            try {
                list.removeAll();
                for (var i=0;i<matches.length && i<showMax;i++) {
                    var r=matches[i];
                    list.add('item',(r.hidden?'[关] ':'')+(r.locked?'[锁] ':'')+(r.group?'▸ ':r.text?'T   ':'    ')+r.name+
                        (related && r.path ? '  ·  '+r.path : ''));
                }
                if (matches.length) { list.selection=picked; if (picked) list.revealItem(list.selection); }
            } finally { changing=false; }
            details(); reset.enabled=!!hit;
            var hint=' · 滚轮缩放，拖动平移，双击列表定位';
            if (matches.length>showMax) hint=' · 仅列前 '+showMax+'，请缩小范围';
            else if (!matches.length) hint=hit ? ' · 请清除定位或调整筛选' : ' · 调整筛选或勾选「含隐藏」';
            else if (hit) hint=' · 重复点按轮选，双击列表定位';
            else if (related) hint=' · 所选层的匹配位置，清空可退出';
            message((hit ? '此处  ' : '')+matches.length+' 项'+hint+(skipped?' · 已跳过 '+skipped+' 处':''));
        }
        function read(comp, keep, data) {
            if (!(comp instanceof CompItem)) throw Error('请先在 AE 打开 PSD 的总合成');
            if (!data) data=index(comp);
            var same=keep && root===comp && width===comp.width && height===comp.height;
            var prior=same && current(), preferred=null;
            root=comp; width=root.width; height=root.height; rows=data.items; skipped=data.skipped;
            drag=null; pointer=null; image=null; related=null; epoch++;
            if (!same) { hit=null; resetZoom(); }
            changing=true;
            try {
                var previous=keep && scopes.selection ? groups[scopes.selection.index-1] : null, picked=0;
                groups=[]; scopes.removeAll(); scopes.add('item','全部板块');
                for (var j=0;j<rows.length;j++) {
                    var g=rows[j];
                    if (prior && prior.id===g.id && prior.path===g.path) preferred=g;
                    if (!g.group) continue;
                    groups.push(g);
                    scopes.add('item',(g.hidden?'[关] ':'')+(g.path ? g.path+' / ' : '')+g.name);
                    if (previous && previous.id===g.id && previous.path===g.path) picked=groups.length;
                }
                scopes.selection=picked;
            } finally { changing=false; }
            if (!keep) { query.text=''; mode.selection=0; off.value=false; }
            title.text=comp.name+'   ·   '+width+' × '+height; title.helpTip=title.text;
            render(preferred);
        }
        function choose(action) {
            run(function () {
                var r=current();
                if (!r) return;
                if (action==='block') r=r.block;
                var count=select(r,action==='batch' ? matches : [r]);
                message('已选 '+count+' 项  ·  '+r.layer.containingComp.name+(r.hidden?'  ·  原开关未改':''));
            });
        }
        function clickAt(x,y) {
            if (!root) return;
            var v=viewport(); if (v.k<=0) return;
            x=(x-v.x)/v.k; y=(y-v.y)/v.k;
            // A new scale changes the 3-pixel tolerance. Repick instead of
            // cycling the old neighbours when zooming in on a tiny part.
            if (hit && Math.abs(hit.pad*v.k-3)<0.01 && list.selection && matches.length>1 &&
                    Math.abs(x-hit.x)*v.k<2 && Math.abs(y-hit.y)*v.k<2) {
                list.selection=(list.selection.index+1)%Math.min(matches.length,showMax);
                list.revealItem(list.selection); details();
                message('重叠候选 '+(list.selection.index+1)+' / '+matches.length+'  ·  双击列表定位');
                return;
            }
            hit=x>=0 && y>=0 && x<=width && y<=height ? {x:x,y:y,pad:3/v.k} : null;
            render();
        }
        function track(e) { pointer={x:e.clientX,y:e.clientY}; }
        function move(e) {
            track(e);
            if (!drag) return;
            var dx=pointer.x-drag.x, dy=pointer.y-drag.y;
            if (!drag.moved && dx*dx+dy*dy<16) return;
            drag.moved=true;
            if (drag.v.zoom>1) { focus=pan(drag.v,dx,dy); redraw(); }
        }
        canvas.addEventListener('mouseover',track);
        canvas.addEventListener('mousedown',function (e) {
            e.preventDefault();
            if (!root || e.button>0) { drag=null; return; }
            track(e); drag={x:pointer.x,y:pointer.y,v:viewport(),moved:false};
        });
        canvas.addEventListener('mousemove',move);
        canvas.addEventListener('mouseup',function (e) {
            if (!drag) return;
            var start=drag; move(e); drag=null;
            if (!start.moved) clickAt(start.x,start.y);
        });
        canvas.addEventListener('mouseout',function () { drag=null; pointer=null; });
        function magnify(steps,at) {
            if (!root || drag || !steps) return false;
            var v=viewport(), next=clamp(v.zoom*Math.pow(2,steps/3),1,maxZoom);
            if (next===v.zoom) return false;
            setFocus(zoomAt(v,at ? at.x : v.cx,at ? at.y : v.cy,next));
            return true;
        }
        // A wheel tick produces changing and change for the same value. Consume
        // it once and recenter the slider, even at the ends of the zoom range.
        canvas.onChanging=canvas.onChange=function () {
            if (painting || canvas.value===wheelValue) return;
            var delta=wheelValue-canvas.value;
            if (!magnify(clamp(delta,-6,6),pointer)) redraw();
        };
        load.onClick=function () { run(function () { read(app.project.activeItem,false); }); };
        follow.onClick=function () { run(function () {
            var comp=app.project.activeItem;
            if (!(comp instanceof CompItem) || !comp.selectedLayers.length) throw Error('先在时间线选择图层');
            var main=root || comp, data=index(main), found=fromTimeline(data.items,comp);
            var one=found.length===1 ? found[0] : null, scope=one && one.block;
            read(main,false,data);
            changing=true;
            try {
                for (var j=0;j<found.length;j++) if (found[j].hidden) off.value=true;
                if (scope) {
                    for (j=0;j<groups.length;j++) if (groups[j]===scope) { scopes.selection=j+1; break; }
                } else related=found;
            } finally { changing=false; }
            render(one);
            if (scope) message('所属板块：'+scope.name+'  ·  可切换文字 / 图形');
        }); };
        minus.onClick=function () { magnify(-1,null); };
        plus.onClick=function () { magnify(1,null); };
        fit.onClick=function () { setFocus(null); };
        zoom.onClick=function () {
            var row=current();
            if (row && row.box) setFocus(focusBox(viewport(),row.box));
        };
        refresh.onClick=function () { run(function () { read(root,true); }); };
        back.onClick=function () { run(function () { if (root) root.openInViewer(); }); };
        capture.onClick=function () { run(function () {
            read(root,true); message('正在读取画面…');
            var request=epoch;
            capture.enabled=false; try { frame(root,function (img,reason) {
                capture.enabled=true;
                if (request!==epoch) return;
                image=img; redraw();
                message(reason || '滚轮缩放 · 拖动平移 · 单击选点，双击列表定位');
            }); } catch (err) { capture.enabled=true; throw err; }
        }); };
        reset.onClick=function () { hit=null; render(); };
        clear.onClick=function () { hit=null; related=null; resetZoom(); query.text=''; mode.selection=0; scopes.selection=0; render(); };
        scopes.onChange=function () {
            if (changing) return;
            var group=scopes.selection && groups[scopes.selection.index-1];
            related=null; resetZoom();
            if (group && group.hidden) off.value=true;
            hit=null; render();
        };
        query.onChanging=mode.onChange=off.onClick=function () { render(); };
        query.addEventListener('keydown',function(e) { if (e.keyName==='Enter') choose('one'); });
        list.onChange=details; list.onDoubleClick=jump.onClick=function () { choose('one'); };
        block.onClick=function () { choose('block'); };
        batch.onClick=function () { choose('batch'); };
        win.onResizing=win.onResize=function () { drag=null; pointer=null; this.layout.resize(); };
        win.onDeactivate=function () { drag=null; pointer=null; };
        win.onClose=function () { epoch++; };
        details(); reset.enabled=false;
        win.layout.layout(true);
        // Give extra height to the preview and results rather than stretching
        // the search and toolbar rows on a tall second monitor.
        var fixed=[top,header,tools,scopes,find,status,actions,path];
        for (var i=0;i<fixed.length;i++) if (fixed[i].size[1]>0)
            fixed[i].maximumSize.height=fixed[i].size[1];
        if (!docked) { win.center(); win.show(); }
        if (app.project && app.project.activeItem instanceof CompItem) load.onClick();
        return win;
    }
    return buildUI();
})(this);
