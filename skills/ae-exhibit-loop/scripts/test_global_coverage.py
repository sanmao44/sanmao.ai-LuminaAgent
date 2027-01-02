"""Low-cost synthetic checks for global candidate detection and coverage reporting."""
import tempfile
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from PIL import Image,ImageDraw
from visual import element_cards,rounded_corner_radius,sweep_color,circular_outline,rectangular_outline
from plan import compile_plan,suggest,coverage_report,surface_allowed,motion_candidates,visible_candidate,frame_candidate
from bridge import LoopError,PreviewBudget,required_headroom
from review import scan_sequence,neutral_references,intentionally_swept_text_ids
import loop

def run():
    size=(192,108); cols=10
    rows=[
        dict(id=1,n="shape 01",k="shape",b=[.10,.10,.30,.16]),
        dict(id=2,n="shape 02",k="shape",b=[.50,.50,.12,.006]),
        dict(id=3,n="虚线轨迹",k="stroke",b=[.10,.65,.18,.004],dash=True),
        dict(id=4,n="WiFi 信号",k="shape",b=[.70,.28,.06,.07]),
        dict(id=5,n="主题标题",k="text",b=[.16,.16,.12,.04],flags=["protect"]),
        dict(id=6,n="高亮词",k="text",b=[.72,.18,.10,.04],flags=["protect"]),
        dict(id=7,n="层 07",k="bitmap",b=[.39,.35,.22,.20]),
        dict(id=8,n="装饰图形",k="shape",b=[.80,.72,.08,.08]),
        dict(id=9,n="背景色块",k="bitmap",b=[.08,.72,.20,.12]),
        dict(id=10,n="层 10",k="bitmap",b=[0,0,1,1]),
        dict(id=11,n="shape 11",k="shape",b=[.60,.10,.25,.13333]),
        dict(id=12,n="shape 12",k="shape",b=[.10,.65,.20,.10667]),
        dict(id=13,n="shape 13",k="shape",b=[.65,.65,.22,.11733]),
        dict(id=14,n="IP Fault Mgmt: AI-Powered Network O&M",k="bitmap",b=[.08,.03,.70,.04],flags=["protect"]),
        dict(id=15,n="logo accent",k="bitmap",b=[.01,.03,.04,.025],flags=["protect"]),
        dict(id=16,n="广域氛围光",k="shape",b=[.06,.32,.88,.56]),
        dict(id=22,n="纵向大范围光束",k="shape",b=[.42,.13,.16,.72]),
        dict(id=23,n="旋转装饰环",k="shape",b=[.30,.70,.16,.16]),
    ]
    data=dict(comp=dict(id=33,n="synthetic",w=1920,h=1080,dur=10,fps=25),rev=1,layers=rows,warnings=[])
    sheet=Image.new("RGBA",(size[0]*cols,size[1]*2),(0,0,0,0))
    for i in range(15):
        tile=Image.new("RGBA",size,(0,0,0,0));draw=ImageDraw.Draw(tile)
        if i in (0,10,11,12):draw.rounded_rectangle((24,16,166,92),radius=8,outline=(220,250,255,255),width=5)
        elif i==1:draw.line((12,54,180,54),fill=(180,240,230,255),width=5)
        elif i==2:draw.line((10,54,182,54),fill=(180,240,230,255),width=3)
        elif i==3:
            draw.arc((28,22,164,136),200,340,fill=(130,240,220,255),width=5)
            draw.arc((50,44,142,120),200,340,fill=(130,240,220,255),width=5)
        elif i in (4,5):draw.text((18,38),"标题",fill=(245,245,245,255))
        elif i in (6,9):
            for y in range(12,96,4):
                for x in range(14,180,4):
                    c=((x*3+y*5)%200+35,(x*7+y*2)%200+35,(x+y*9)%200+35,255) if i==6 else (48,70,92,255)
                    draw.rectangle((x,y,x+3,y+3),fill=c)
        elif i==7:draw.ellipse((55,28,135,88),fill=(80,120,170,255))
        elif i==14:
            for radius in range(70,5,-5):
                alpha=max(2,round((70-radius)*.7))
                draw.ellipse((96-radius,54-radius*.55,96+radius,54+radius*.55),fill=(90,160,45,alpha))
        else:draw.rectangle((0,0,size[0],size[1]),fill=(80,110,140,255))
        sheet.alpha_composite(tile,((i%cols)*size[0],(i//cols)*size[1]))
    circular=Image.new("RGBA",size,(0,0,0,0));ImageDraw.Draw(circular).ellipse((52,10,140,98),outline=(45,190,88,255),width=5)
    assert circular_outline(circular) and not rectangular_outline(circular),"a circular ring was misclassified as a rectangular frame"
    pill=Image.new("RGBA",size,(0,0,0,0));ImageDraw.Draw(pill).rounded_rectangle((64,44,128,56),radius=6,outline=(45,190,88,255),width=2)
    assert rectangular_outline(pill) and rounded_corner_radius(pill) is not None,"a small rounded UI frame lost its corner geometry"
    for row in rows:
        row["previewRect"]=[6,6,180,96]
    special=Image.new("RGBA",(size[0]*2,size[1]),(0,0,0,0))
    beam=Image.new("RGBA",size,(0,0,0,0));bd=ImageDraw.Draw(beam)
    for width,alpha in ((26,70),(18,115),(10,190)):
        bd.line((96-width//2,12,96-width//2,96),fill=(45,190,88,alpha),width=1)
        bd.line((96+width//2,12,96+width//2,96),fill=(45,190,88,alpha),width=1)
    ring=Image.new("RGBA",size,(0,0,0,0));rd=ImageDraw.Draw(ring)
    rd.ellipse((52,10,140,98),outline=(55,160,235,255),width=5)
    rd.line((96,8,120,21),fill=(55,160,235,255),width=5)
    special.alpha_composite(beam,(0,0));special.alpha_composite(ring,(size[0],0))
    with tempfile.TemporaryDirectory(prefix="ae-loop-coverage-test-") as root:
        png=Path(root)/"tiles.png";sheet.save(png)
        second=Path(root)/"special.png";special.save(second)
        element_cards(data,[dict(file=str(png),ids=list(range(1,15))+[16],w=size[0],h=size[1],cols=cols),
                            dict(file=str(second),ids=[22,23],w=size[0],h=size[1],cols=2)],Path(root))
        assert rows[0].get("frameCandidate") is True,"rectangular outline was missed"
        assert rows[0].get("frameBounds") is not None and abs(rows[0]["frameBounds"][0]-.1)<.02,"visible panel alpha bounds were not mapped back to source geometry"
        assert rows[0].get("frameRadius") is not None and abs(rows[0]["frameRadius"]-8/76)<.035,"rounded corner geometry was not estimated"
        assert all(rows[key-1].get("frameCandidate") is True for key in (11,12,13)),"unlabeled quadrant frames were missed"
        assert rows[1].get("lineCandidate") is True,"thin line candidate was missed"
        assert rows[6].get("surfaceCandidate") is True,"named image surface was missed"
        assert rows[8].get("surfaceCandidate") is not True,"flat fill was misclassified as image material"
        assert rows[9].get("surfaceCandidate") is not True,"full-frame raster was swept without review"
        assert rows[15].get("glowCandidate") is True,"named broad ambient glow was missed"
        assert rows[-2].get("glowCandidate") is True and rows[-2].get("sweepDir")==90,"vertical beam direction was not retained"
        assert rows[-1].get("rotatableCandidate") is True,"named decorative ring was not classified for rotation"
        filled_box=dict(id=24,n="框 · 填充底板",k="bitmap",b=[.2,.2,.2,.1],frameCandidate=False)
        assert not frame_candidate(filled_box) and not motion_candidates(dict(data,layers=rows+[filled_box]),filled_box),\
            "a visually rejected fill layer was promoted back to a frame by its name"
        proposal=suggest(data)
        compiled=compile_plan(data,proposal)
        motions={key:op["mode"] for op in compiled["ops"] for key in op["ids"]}
        for key in (1,2,3,5,6,11,12,13,14,16,22,23):assert key in motions,f"recognized target {key} lacks motion"
        assert motions[1]=="frame" and motions[2]=="light" and motions[3]=="dash"
        assert 4 not in motions and rows[3].get("waveCandidate") is True,"wave candidate without a reviewed source trace was animated"
        assert motions[5]=="light" and motions[6]=="light"
        assert motions[23]=="turn" and next(op for op in compiled["ops"] if 22 in op["ids"])["dir"]==90,"special element motion classification lost its source direction"
        assert next(op for op in compiled["ops"] if 16 in op["ids"])["family"]=="surface"
        assert next(op for op in compiled["ops"] if op["mode"]=="frame")["amp"]>=.5
        assert next(op for op in compiled["ops"] if 2 in op["ids"])["amp"]>=.5
        assert next(op for op in compiled["ops"] if 16 in op["ids"])["amp"]>=.45
        assert all(op["family"]=="line" for op in compiled["ops"] if 2 in op["ids"])
        frame_ops=[op for op in compiled["ops"] if op["mode"]=="frame"]
        assert len(frame_ops)==4 and len({op["phase"] for op in frame_ops})==4,"panel phases are not spatially separated"
        assert {op["dir"] for op in frame_ops}=={-1,1},"panel flow direction is not varied"
        planned_frames=[row for row in proposal["coverage"]["rows"] if row["id"] in (1,11,12,13)]
        assert len({row["phaseGroup"] for row in planned_frames})==4
        assert len({row["phase"] for row in planned_frames})==4
        coverage=proposal["coverage"]
        assert coverage["recognizedUnplanned"]==[4],coverage["recognizedUnplanned"]
        assert set((8,9,10)).issubset(set(coverage["visualReview"])),coverage["visualReview"]
        assert coverage["recognizedHandled"]==coverage["recognized"]-len(coverage["recognizedUnplanned"]),coverage
        assert surface_allowed(dict(id=15,n="KPI value",k="bitmap",b=[.08,.03,.70,.04],flags=["protect"]),"title",data["comp"]) is False
        title_plan=compile_plan(data,{"ops":[{"fx":"SWEEP","mode":"light","surface":"title","ids":[14],"amp":.16}]})
        assert title_plan["ops"][0]["ids"]==[14],"layer-local title light should not be blocked by unrelated overlapping art"
        default_title=compile_plan(data,{"ops":[{"fx":"SWEEP","mode":"light","surface":"title","ids":[14]}]})
        assert default_title["ops"][0]["amp"]>=.52,"default title sweep may be too faint to notice at 100%"
        protected_frame=dict(id=16,n="独立卡片框",k="bitmap",b=[.34,.34,.22,.12],flags=["protect"],frameCandidate=True)
        protected_frame["frameBounds"]=[.1,.1,.8,.8]
        frame_data=dict(data,layers=rows+[protected_frame])
        frame_plan=compile_plan(frame_data,{"ops":[{"fx":"SWEEP","mode":"frame","ids":[16],
            "frame":{"radius":.03,"stroke":.003}}]})
        assert frame_plan["ops"][0]["ids"]==[16],"confirmed protected frame overlay should be allowed"
        assert frame_plan["ops"][0]["frame"]["boundsById"]["16"]==[.1,.1,.8,.8],"per-layer visible frame bounds were not carried into the AE project"
        hex_data=dict(data,layers=rows+[dict(id=19,n="六边形外框",k="shape",b=[.32,.64,.09,.18])])
        hex_plan=compile_plan(hex_data,{"ops":[{"fx":"SWEEP","mode":"frame","ids":[19],
            "frame":{"shape":"hexagon","stroke":.003},"amp":.58}]})
        assert hex_plan["ops"][0]["frame"]["shape"]=="hexagon","irregular frames should preserve their confirmed outline"
        shared=dict(id=17,n="预合成卡片",k="comp",b=[.72,.28,.1,.178],flags=["shared"])
        shared_data=dict(data,layers=rows+[shared])
        assert visible_candidate(shared) and "group" in motion_candidates(shared_data,shared)
        shared_coverage=coverage_report(shared_data,{})
        assert next(row for row in shared_coverage["rows"] if row["id"]==17)["state"]=="recognized-unplanned"
        group_plan=compile_plan(shared_data,{"ops":[{"fx":"SWEEP","mode":"light","surface":"group",
            "family":"surface","ids":[17],"amp":.5}]})
        assert group_plan["ops"][0]["ids"]==[17],"explicit shared-component surface sweep should be allowed"
        combo=compile_plan(shared_data,{"ops":[
            {"fx":"SWEEP","mode":"frame","ids":[17],"frame":{"radius":.04,"stroke":.003}},
            {"fx":"SWEEP","mode":"light","surface":"group","family":"surface","ids":[17],"amp":.5}]})
        assert len(combo["ops"])==2,"a coherent shared card should allow one outline and one group surface sweep"
        combo_coverage=coverage_report(shared_data,{"ops":[
            {"fx":"SWEEP","mode":"frame","ids":[17]},
            {"fx":"SWEEP","mode":"light","surface":"group","ids":[17]}]})
        assert len(next(row for row in combo_coverage["rows"] if row["id"]==17)["motions"])==2,"coverage should retain both effects"
        wave_trace={"reviewed":True,"isolated":True,"hideSource":True,"box":[0,0,1,1],"origin":[.5,.75],"run":"offset","stagger":.2,
                    "paths":[{"name":"原有 WiFi 外弧","vertices":[[.25,.60],[.5,.38],[.75,.60]],"stroke":"#4BCB7A","width":.012,
                              "in":[[0,0],[0,0],[0,0]],"out":[[0,0],[0,0],[0,0]]}]}
        wave_layer=dict(id=26,n="WiFi 弧线",k="bitmap",b=[.4,.3,.12,.12])
        wave_data=dict(data,layers=rows+[wave_layer])
        wave=compile_plan(wave_data,{"ops":[{"fx":"WAVE","mode":"trace","ids":[26],"trace":wave_trace,"amp":.28}]})
        assert wave["ops"][0]["trace"]["run"]=="offset" and wave["ops"][0]["trace"]["paths"][0]["stroke"]=="#4BCB7A","reviewed existing WiFi arcs did not compile as a source-matched redraw"
        try:compile_plan(wave_data,{"ops":[{"fx":"WAVE","mode":"trace","ids":[26],"trace":dict(wave_trace,isolated=False)}]})
        except LoopError:pass
        else:raise AssertionError("mixed or unisolated source was allowed to be hidden")
        cutout_trace=dict(wave_trace,sourceMode="cutout",preserveRest=True,clearOfProtected=True,
                          cutout=[[.10,.45],[.90,.45],[.90,.58],[.10,.58]])
        mixed=dict(id=24,n="说明旁的箭头素材",k="bitmap",b=[.2,.2,.6,.25],flags=["protect"])
        mixed_data=dict(data,layers=rows+[mixed])
        cutout_plan=compile_plan(mixed_data,{"ops":[{"fx":"WAVE","mode":"trace","ids":[24],"trace":cutout_trace}]})
        assert cutout_plan["ops"][0]["trace"]["sourceMode"]=="cutout" and cutout_plan["ops"][0]["trace"]["preserveRest"] is True,"mixed-layer cutout failed to preserve unrelated pixels"
        split_trace=dict(cutout_trace);split_trace.pop("cutout")
        split_trace["cutouts"]=[[[.10,.45],[.44,.45],[.44,.58],[.10,.58]],[[.56,.45],[.90,.45],[.90,.58],[.56,.58]]]
        split_plan=compile_plan(mixed_data,{"ops":[{"fx":"WAVE","mode":"trace","ids":[24],"trace":split_trace}]})
        assert len(split_plan["ops"][0]["trace"]["cutouts"])==2,"separated WiFi arc groups did not retain independent source masks"
        arrow_trace=dict(cutout_trace,paths=[
            {"name":"原虚线","vertices":[[.15,.5],[.84,.5]],"stroke":"#36B96D","width":.012,"dash":[.018,.012]},
            {"name":"原箭头头","closed":True,"vertices":[[.78,.44],[.9,.5],[.78,.56]],"fill":"#36B96D","animate":False}
        ])
        arrow_layer=dict(id=25,n="说明旁的箭头虚线",k="bitmap",b=[.2,.2,.6,.25],flags=["protect"])
        arrow_data=dict(data,layers=rows+[arrow_layer])
        arrow_plan=compile_plan(arrow_data,{"ops":[{"fx":"SWEEP","mode":"dash","ids":[25],"trace":arrow_trace,"dir":1}]})
        assert arrow_plan["ops"][0]["trace"]["paths"][1]["fill"]=="#36B96D","bitmap arrow head was not retained in the redraw"
        path_trace=dict(cutout_trace,paths=[
            {"name":"原有折线线身","vertices":[[.12,.12],[.12,.82],[.80,.82]],"stroke":"#36B96D","width":.012},
            {"name":"原有箭头头","closed":True,"vertices":[[.72,.72],[.90,.82],[.72,.92]],
             "fill":"#36B96D","animate":False}
        ])
        path_plan=compile_plan(arrow_data,{"ops":[{"fx":"SWEEP","mode":"path","ids":[25],"trace":path_trace,"dir":1}]})
        assert path_plan["ops"][0]["trace"]["paths"][1]["animate"] is False and \
               path_plan["ops"][0]["mode"]=="path","reviewed bitmap arrow did not compile as a tapered source-path sweep"
        invalid_path=dict(path_trace,paths=[dict(path_trace["paths"][0],fill="#36B96D")])
        try:compile_plan(arrow_data,{"ops":[{"fx":"SWEEP","mode":"path","ids":[25],"trace":invalid_path}]})
        except LoopError:pass
        else:raise AssertionError("animated bitmap path was allowed to fill over its source geometry")
        round_ring=dict(id=21,n="圆环装饰",k="shape",b=[.15,.8,.1,.17778])
        round_plan=compile_plan(dict(data,layers=rows+[round_ring]),{"ops":[{"fx":"ROTATE","mode":"turn","ids":[21],"dir":1}]})
        assert round_plan["ops"][0]["ids"]==[21],"square circular ornaments should rotate without false rectangular-corner clipping"
        shared_signal=compile_plan(shared_data,{"ops":[{"fx":"SWEEP","mode":"signal","ids":[17],"dir":180,"amp":.62,"reviewed":True}]})
        assert shared_signal["ops"][0]["mode"]=="signal","explicitly reviewed shared arrow comps should allow directional signal sweeps"
        try:compile_plan(shared_data,{"ops":[{"fx":"SWEEP","mode":"signal","ids":[17],"dir":180,"amp":.62}]})
        except LoopError:pass
        else:raise AssertionError("unreviewed arrow direction was allowed")
        protected_accent=dict(id=27,n="主标题下的独立装饰线",k="bitmap",b=[.02,.09,.24,.013],
                              flags=["protect"],lineCandidate=True,signalCandidate=True)
        accent_data=dict(data,layers=rows+[protected_accent])
        accent=compile_plan(accent_data,{"ops":[{"fx":"SWEEP","mode":"signal","ids":[27],"dir":0,"reviewed":True}]})
        assert accent["ops"][0]["reviewed"] is True and accent["ops"][0]["reviewedLine"] is True,\
               "visually reviewed isolated title underline did not carry its runtime safety marker"
        try:compile_plan(accent_data,{"ops":[{"fx":"SWEEP","mode":"signal","ids":[27],"dir":0}]})
        except LoopError:pass
        else:raise AssertionError("protected text-adjacent line was allowed to sweep without visual review")
        shared_frame=compile_plan(shared_data,{"ops":[{"fx":"SWEEP","mode":"frame","ids":[17],
            "frame":{"radius":.04,"stroke":.003},"amp":.56}]})
        assert shared_frame["ops"][0]["ids"]==[17],"shared-component frame overlay should be allowed"
        default_frame=compile_plan(data,{"ops":[{"fx":"SWEEP","mode":"frame","ids":[16],
            "frame":{"radius":.03,"stroke":.003}}]})
        assert default_frame["ops"][0]["amp"]>=.58,"omitted frame intensity should remain clearly visible"
        path_data=dict(data,layers=rows+[dict(id=18,n="独立路径",k="stroke",b=[.05,.42,.28,.004])])
        path_proposal=suggest(path_data)
        assert next(op for op in path_proposal["ops"] if 18 in op["ids"])["amp"]>=.6
        rotated_path=dict(id=20,n="旋转虚线箭头",k="stroke",b=[.50,.34,.01,.14],flags=["rotated"],dash=True)
        rotated_data=dict(data,layers=rows+[rotated_path])
        assert visible_candidate(rotated_path),"safe rotated paths should remain available for model review"
        assert "dash" in motion_candidates(rotated_data,rotated_path),"a visually reviewed rotated arrow should remain eligible for directional Dash flow"
        assert next(row for row in coverage_report(rotated_data,{})["rows"] if row["id"]==20)["state"]=="recognized-unplanned","safe rotated paths should remain in the actionable coverage bucket"
        rotated_plan=compile_plan(rotated_data,{"ops":[{"fx":"SWEEP","mode":"dash","ids":[20],"dir":-1}]})
        assert rotated_plan["ops"][0]["ids"]==[20],"rotated arrow Dash flow should be allowed on a safe single path"
        frozen=coverage_report(data,{"ops":[{"fx":"STATIC","ids":[8],"scope":"layer",
                                               "reason":"装饰图形与说明文字处于同一位图层"}]})
        assert 8 not in frozen["visualReview"] and frozen["staticReasonMissing"]==[]
        assert next(row for row in frozen["rows"] if row["id"]==8)["reason"]=="装饰图形与说明文字处于同一位图层"
        static_override={"ops":[{"fx":"STATIC","ids":[8],"scope":"layer","reason":"保留原图形"},
                                {"fx":"SWEEP","mode":"light","ids":[8,7]}]}
        assert not any(8 in op["ids"] for op in compile_plan(data,static_override)["ops"])
        assert next(row for row in coverage_report(data,static_override)["rows"] if row["id"]==8)["state"]=="explicit-static"
        assert coverage_report(data,{"ops":[{"fx":"STATIC","ids":[8]}]})["staticReasonMissing"]==[8]
        story={"story":[{"fx":"STATIC","ids":[8],"scope":"layer","reason":"合并内容不拆分"},
                        {"fx":"SWEEP","mode":"light","ids":[7],"at":[0,10]}]}
        story_plan=compile_plan(data,story)
        assert len(story_plan["ops"])==1 and 7 in story_plan["ops"][0]["ids"]
        assert next(row for row in coverage_report(data,story)["rows"] if row["id"]==8)["reason"]=="合并内容不拆分"
        assert next(op for op in compiled["ops"] if 16 in op["ids"])["dir"]==0,"horizontal glow sweep changed direction"
        red=Image.new("RGBA",(32,32),(205,38,55,255));green=Image.new("RGBA",(32,32),(35,150,62,255))
        rc=sweep_color(red);gc=sweep_color(green)
        assert rc!="#FFFFFF" and gc!="#FFFFFF" and int(rc[1:3],16)>int(rc[3:5],16)*2,"red sweep did not preserve the source hue"
        assert int(gc[3:5],16)>int(gc[1:3],16)*1.25,"green sweep did not preserve the source hue"
        assert compile_plan(dict(data,layers=rows+[dict(id=23,n="红色框",k="shape",b=[.1,.1,.3,.16],sweepColor="#F24254")]),
            {"ops":[{"fx":"SWEEP","mode":"frame","ids":[23],"frame":{"radius":.03}}]})["ops"][0]["color"][:3]==[242/255,66/255,84/255],"source-matched frame color was not selected"
        print("PASS source-matched color, visible frame bounds, reviewed redraws, global categories, directional glow, multi-quadrant phases, continuous dash flow and protected text")

def check_memory_preflight():
    with tempfile.TemporaryDirectory(prefix="ae-loop-memory-test-") as root:
        psd=Path(root)/"large.psd";psd.write_bytes(b"fixture")
        args=SimpleNamespace(input=str(psd),isolated=False,out=None,comp="",fps=25,add=False)
        with patch.object(loop,"find_ae") as process_check, \
             patch.object(loop,"require_memory",side_effect=LoopError("fixture low memory")) as memory_check, \
             patch.object(loop,"session",side_effect=AssertionError("session created before memory check")):
            try:loop.inspect(args)
            except LoopError as exc:assert "fixture low memory" in str(exc)
            else:raise AssertionError("low-memory preflight did not stop inspect")
        process_check.assert_called_once_with(False)
        memory_check.assert_called_once()
    print("PASS process and memory preflight happen before session creation or PSD copy")

def check_preview_budget_hysteresis():
    assert required_headroom({"assetBytes":0})==2048
    assert required_headroom({"assetBytes":512*1024*1024-1})==2048
    assert required_headroom({"assetBytes":512*1024*1024})==4096
    assert required_headroom({"assetBytes":0,"fullCheck":True})==4096
    with tempfile.TemporaryDirectory(prefix="ae-loop-preview-budget-test-") as root:
        run=Path(root);budget=PreviewBudget(run,4096)
        budget.update(4096)
        assert not list(run.glob("memory-*.low")),"preview paused at the exact safe threshold"
        budget.update(4095)
        assert budget.waiting and (run/"memory-0.low").exists(),"large-task low-memory pause was not signalled"
        budget.update(4607)
        assert budget.waiting and not (run/"memory-0.ok").exists(),"resume did not require hysteresis buffer"
        budget.update(4608)
        assert not budget.waiting and (run/"memory-0.ok").exists(),"preview did not resume above the task buffer"
        budget.update(4095)
        assert budget.waiting and (run/"memory-1.low").exists(),"next low-memory cycle was not signalled"
    print("PASS preview pauses below task headroom and resumes only after a 512 MiB recovery buffer")

def check_auto_review_status():
    with tempfile.TemporaryDirectory(prefix="ae-loop-auto-review-test-") as root:
        local=Path(root)/"LocalAppData";work=local/"Codex"/"ae-exhibit-loop"/"run-auto-review"
        page=work/"1";page.mkdir(parents=True)
        data=dict(comp=dict(id=35,n="mock",w=1920,h=1080,dur=10,fps=25),rev=1,
                  layers=[dict(id=21,n="surface",k="bitmap",b=[.1,.1,.3,.2])],warnings=[])
        spec={"ops":[{"fx":"SWEEP","mode":"light","ids":[21]}]}
        job=dict(conf={"mode":"active","count":0},dest=None,asset="",digest="",ref="unused.png")
        for name,value in (("layers.json",data),("proposal.json",spec),("job.json",job)):
            (page/name).write_text(json.dumps(value),encoding="utf-8")
        args=SimpleNamespace(input=str(work),plan=None,draft=False,auto=True,save_version=False,
                             revision=False,trial=False,full_check=False)
        def fake_launch(folder,fields,*,timeout,review):
            review({})
            return {"added":0,"responses":[]}
        previous=__import__("os").environ.get("LOCALAPPDATA")
        __import__("os").environ["LOCALAPPDATA"]=str(local)
        try:
            with patch.object(loop,"launch",side_effect=fake_launch), \
                 patch.object(loop,"evaluate",return_value={"status":"pass","notes":[],"problems":[],"steps":[]}), \
                 patch.object(loop,"output"):
                loop.apply(args)
        finally:
            if previous is None:__import__("os").environ.pop("LOCALAPPDATA",None)
            else:__import__("os").environ["LOCALAPPDATA"]=previous
        audit=json.loads(next(page.glob("edit-*/inspection.json")).read_text(encoding="utf-8"))
        assert audit["status"]=="review" and any("规则自动提案" in note for note in audit["notes"]),audit
    print("PASS auto proposal cannot report full visual coverage as accepted")

def check_large_psd_timeout():
    assert loop.inspection_timeout(940_000_000,True)==900
    assert loop.inspection_timeout(20_000_000,True)==300
    assert loop.inspection_timeout(20_000_000,False)==180
    assert loop.apply_timeout(940_000_000,153,55,False)==900
    assert loop.apply_timeout(0,153,55,False)==689
    assert loop.apply_timeout(0,153,55,True)==1200
    print("PASS large-project inspection/apply receipt windows scale with PSD size and scene load")

def check_sparse_full_loop_review():
    frame_ids=[0,1,4,7,8,9]
    levels=[0,4,16,28,32,36]
    with tempfile.TemporaryDirectory(prefix="ae-loop-sparse-review-") as root:
        paths=[]
        for index,level in enumerate(levels):
            path=Path(root)/f"frame-{index}.png"
            Image.new("RGB",(24,16),(level,level,level)).save(path)
            paths.append(str(path))
        selected=[0,1,8,9]
        selected_paths=[paths[frame_ids.index(frame)] for frame in selected]
        problems=[];notes=[]
        result=scan_sequence(paths,Image.open(paths[0]).convert("RGB"),10,frame_ids,selected,selected_paths,problems,notes)
        assert result.size==(24,16) and not problems,"sparse full-loop review rejected a valid sampled sequence"
        try:
            scan_sequence(paths,Image.open(paths[0]).convert("RGB"),10,frame_ids,selected,[*selected_paths[:-1],paths[0]],[],[])
        except ValueError:
            pass
        else:
            raise AssertionError("sparse review accepted a reference that did not match its source frame")
    print("PASS sparse full-loop review keeps exact seam frames and verifies sampled frame references")

def check_neutral_reference_choice():
    quiet=["muted-0.png","muted-1.png","muted-2.png"]
    assert neutral_references(quiet,None)==[quiet[0]]*len(quiet),"static replacement geometry was compared to the untouched source"
    baseline=["source-0.png","source-1.png","source-2.png"]
    assert neutral_references(quiet,baseline)==baseline,"animated source was not compared at matching times"
    print("PASS zero-strength checks preserve static replacements and time-match animated sources")

def check_intentional_text_sweeps():
    plan={"ops":[
        {"fx":"SWEEP","mode":"light","surface":"title","ids":[1]},
        {"fx":"SWEEP","mode":"light","surface":"highlight","ids":[2]},
        {"fx":"SWEEP","mode":"light","surface":"group","ids":[3]},
    ],"still":[2]}
    assert intentionally_swept_text_ids(plan)=={1},"title/highlight sweeps were treated as unintended protected-text changes"
    print("PASS reviewed title sweeps are allowed while static and group-protected text stays guarded")

if __name__=="__main__":
    run()
    check_memory_preflight()
    check_preview_budget_hysteresis()
    check_auto_review_status()
    check_large_psd_timeout()
    check_sparse_full_loop_review()
    check_neutral_reference_choice()
    check_intentional_text_sweeps()
