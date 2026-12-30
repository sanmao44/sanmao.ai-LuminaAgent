"""Optional one-shot artwork. No runtime event is simulated in the looping comp."""
from plan import fields,number,expect,blocked
import re

def responses(data,entries,main):
    expect(type(entries) is list and 1<=len(entries)<=12,"交互配套需要 1–12 个单独事件")
    rows={l["id"]:l for l in data["layers"]}
    frozen={i for op in main if op.get("fx")=="STATIC" for i in op["ids"]}
    used=set();out=[]
    fps=data["comp"]["fps"]
    for event in entries:
        fields(event,("cue","ids","mode","seconds","amp","color","dir"))
        title=event.get("cue");ids=event.get("ids");mode=event.get("mode")
        expect(isinstance(title,str) and title.isprintable() and 0<len(title.strip())<=24 and title.strip() not in used,
               "交互事件名缺失、重复或过长")
        used.add(title.strip())
        expect(mode in ("tap","select","open","switch"),"点击反馈类型无效")
        expect(type(ids) is list and len(ids)==1 and type(ids[0]) is int and ids[0] in rows,"交互需一个独立的目标图层")
        row=rows[ids[0]]
        expect(row["k"]=="bitmap" and not blocked(row) and ids[0] not in frozen,"交互需要未受保护的独立位图")
        expect(row.get("flat"),"需独立普通混合位图。特殊合成或缺少检查信息时请重新读稿")
        x,y,w,h=row["b"]
        expect(x>=-.001 and y>=-.001 and x+w<=1.001 and y+h<=1.001,"交互素材已超出合成边界")
        scale=mode in ("open","switch")
        expect(mode=="switch" or "dir" not in event,"dir 仅用于页面移入")
        expect(not scale or "color" not in event,"弹窗和页面使用原始颜色")
        color=event.get("color","#A7F0ED")
        expect(isinstance(color,str) and re.fullmatch("#[0-9a-fA-F]{6}",color),"交互光色须为 #RRGGBB")
        duration=number(event.get("seconds",.6 if scale else .4),.24,2,"seconds")
        out.append(dict(cue=title.strip(),ids=ids,mode=mode,seconds=round(duration*fps)/fps,
                        color=[int(color[j:j+2],16)/255 for j in (1,3,5)]+[1],
                        amp=number(event.get("amp",.04 if scale else .36),.005,.12 if scale else .85,"amp"),
                        dir=number(event.get("dir",0),-360,360,"dir")))
    return out
