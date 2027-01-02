"""Model-visible layer cards. No OCR or inference from file names is required."""
from hashlib import sha256
import colorsys
import math
import re
from statistics import pstdev
from PIL import Image,ImageDraw,ImageFont,ImageChops,ImageStat,ImageFilter
from artwork import font
from plan import visible_candidate,PHOTO_NAME,GLOW_NAME,WAVE_NAME,ROTATE_NAME,FRAME_NAME

LINE_NAME=re.compile(r"线|连线|引导线|分割线|装饰线|下划线|轨道|rail|line|rule|divider|underline|connector|wire",re.I)
ARROW_NAME=re.compile(r"箭头|箭线|指向|路径线|数据流|arrow|flow|route",re.I)

def preview_bounds(tile,preview_rect=None):
    """Return the visible alpha bounds relative to the source layer's preview rectangle."""
    box=tile.getchannel("A").getbbox()
    if not box:return None
    x,y,w,h=box
    if preview_rect and len(preview_rect)==4:
        px,py,pw,ph=preview_rect
        if pw>0 and ph>0:
            x,y,w,h=(x-px)/pw,(y-py)/ph,w/pw,h/ph
    else:
        tw,th=tile.size
        x,y,w,h=x/tw,y/th,w/tw,h/th
    x=max(0,min(1,x));y=max(0,min(1,y))
    return [round(x,5),round(y,5),round(max(0,min(1-x,w)),5),round(max(0,min(1-y,h)),5)]

def sweep_color(tile,default="#C9F7FF"):
    """Choose a saturated sweep hue from visible source pixels, avoiding white flashes."""
    sample=tile.convert("RGBA").resize((48,27),Image.Resampling.BILINEAR)
    chroma=[]
    for r,g,b,a in sample.getdata():
        if a<64:continue
        hue,sat,val=colorsys.rgb_to_hsv(r/255,g/255,b/255)
        if sat>=.20 and .08<=val<=.99:
            chroma.append((hue,sat,val,max(1,a)))
    if len(chroma)<6:return default
    bins=[0]*36
    for hue,sat,val,alpha in chroma:
        bins[int(hue*36)%36]+=sat*alpha
    peak=max(range(36),key=lambda i:bins[i]);center=(peak+.5)/36
    cluster=[v for v in chroma if min(abs(v[0]-center),1-abs(v[0]-center))<=.075]
    if len(cluster)<4:cluster=chroma
    sx=sum(math.cos(v[0]*2*math.pi)*v[1] for v in cluster)
    sy=sum(math.sin(v[0]*2*math.pi)*v[1] for v in cluster)
    hue=(math.atan2(sy,sx)/(2*math.pi))%1
    sat=max(.48,min(.82,sum(v[1] for v in cluster)/len(cluster)+.14))
    val=max(.76,min(.94,sum(v[2] for v in cluster)+.18))
    rgb=colorsys.hsv_to_rgb(hue,sat,val)
    return "#"+"".join(f"{round(c*255):02X}" for c in rgb)

def rectangular_outline(tile):
    """Flag isolated alpha art with four connected perimeter edges and an open centre."""
    alpha=tile.getchannel("A")
    if alpha.getextrema()[0] >= 250 and alpha.getextrema()[1] >= 250:
        return False
    mask=alpha.point(lambda value:255 if value>=48 else 0)
    box=mask.getbbox()
    if not box:return False
    mask=mask.crop(box)
    w,h=mask.size
    if w<28 or h<8 or min(w,h)/max(w,h)<.045 or circular_outline(tile):return False
    px=mask.load(); depth=max(2,round(min(w,h)*.12))
    left=int(w*.12);right=max(left+1,int(w*.88))
    top=int(h*.12);bottom=max(top+1,int(h*.88))
    def ratio(values):
        total=count=0
        for value in values:
            total+=bool(value);count+=1
        return total/max(1,count)
    edge_top=ratio(px[x,y] for y in range(depth) for x in range(left,right))
    edge_bottom=ratio(px[x,y] for y in range(h-depth,h) for x in range(left,right))
    edge_left=ratio(px[x,y] for x in range(depth) for y in range(top,bottom))
    edge_right=ratio(px[x,y] for x in range(w-depth,w) for y in range(top,bottom))
    inner=ratio(px[x,y] for y in range(int(h*.2),max(int(h*.2)+1,int(h*.8)))
                for x in range(int(w*.2),max(int(w*.2)+1,int(w*.8))))
    density=ratio(px[x,y] for y in range(h) for x in range(w))
    return min(edge_top,edge_bottom,edge_left,edge_right)>=.28 and inner<=.18 and density<=.38

def circular_outline(tile):
    """Reject an isolated thin circular ring from rectangular-frame classification."""
    mask=tile.getchannel("A").point(lambda value:255 if value>=48 else 0)
    box=mask.getbbox()
    if not box:return False
    mask=mask.crop(box);w,h=mask.size
    if min(w,h)<14 or not .76<=w/max(1,h)<=1.32:return False
    px=mask.load(); points=[];inner=total=0
    for y in range(h):
        for x in range(w):
            hit=bool(px[x,y]);total+=hit
            if .34*w<=x<.66*w and .34*h<=y<.66*h:inner+=hit
            if hit and x%2==0 and y%2==0:
                dx=(x-(w-1)/2)/max(1,w/2);dy=(y-(h-1)/2)/max(1,h/2)
                points.append((dx*dx+dy*dy)**.5)
    if not points or inner/max(1,w*h*.1024)>.12:return False
    mean=sum(points)/len(points)
    spread=(sum((v-mean)**2 for v in points)/len(points))**.5/max(.001,mean)
    return .55<=mean<=1.18 and spread<.17 and total/max(1,w*h)<.38

def rounded_corner_radius(tile):
    """Estimate a single circular corner radius only from a transparent silhouette."""
    mask=tile.getchannel("A").point(lambda value:255 if value>=48 else 0)
    box=mask.getbbox()
    if not box:return None
    mask=mask.crop(box);w,h=mask.size
    if min(w,h)<10:return None
    px=mask.load()
    def first(values):
        return next((i for i,value in enumerate(values) if value),None)
    def last(values):
        return next((i for i in range(len(values)-1,-1,-1) if values[i]),None)
    top=[bool(px[x,0]) for x in range(w)];bottom=[bool(px[x,h-1]) for x in range(w)]
    left=[bool(px[0,y]) for y in range(h)];right=[bool(px[w-1,y]) for y in range(h)]
    vals=[first(top),w-1-last(top),first(bottom),w-1-last(bottom),
          first(left),h-1-last(left),first(right),h-1-last(right)]
    if any(value is None for value in vals):return None
    ordered=sorted(vals);radius=(ordered[3]+ordered[4])/2
    if radius<1.2 or ordered[-1]-ordered[0]>max(2,radius*.30):return None
    ratio=radius/min(w,h)
    return round(ratio,5) if .008<=ratio<=.48 else None

def linear_art(layer):
    """Find isolated long, thin layers that can carry a restrained directional sweep."""
    if layer["k"] not in ("shape","bitmap"):return False
    _,_,w,h=layer["b"]
    long=max(w,h);short=min(w,h)
    named=bool(LINE_NAME.search(layer["n"]))
    return long>=.065 and short>=.0015 and short/long<=.11 and (short<=.055 or named)

def textured_surface(layer,tile):
    """Conservative bitmap-only hint for a separate image/material surface."""
    if layer["k"]!="bitmap" or layer.get("flags"):return False
    _,_,w,h=layer["b"]
    area=w*h
    if min(w,h)<.065 or area<.018:return False
    named=bool(PHOTO_NAME.search(layer["n"]))
    if area>.82 and not named:return False
    if named:return True
    box=tile.getchannel("A").getbbox()
    if not box:return False
    art=tile.crop(box).resize((32,18),Image.Resampling.BILINEAR)
    rgba=list(art.getdata())
    samples=[px[:3] for px in rgba if px[3]>=64]
    if len(samples)<80:return False
    channels=list(zip(*samples))
    color_spread=sum(pstdev(values) for values in channels)/3
    unique=len({(r//16,g//16,b//16) for r,g,b in samples})
    gray=art.convert("L")
    edges=gray.filter(ImageFilter.FIND_EDGES)
    edge_mean=ImageStat.Stat(edges,mask=art.getchannel("A")).mean[0]
    # Large gradients, detailed illustrations, and photos pass. Flat UI fills and
    # small glyphs stay for the visual planner to classify from the element sheet.
    return color_spread>=26 and unique>=36 and edge_mean>=9

def element_cards(data,sheets,page):
    lookup={r["id"]:r for r in data["layers"]}
    cards=[]
    for sheet in sheets:
        w,h,c=(sheet[k] for k in ("w","h","cols"))
        with Image.open(sheet["file"]) as src:
            raw=src.convert("RGBA")
        for i,key in enumerate(sheet["ids"]):
            if not key or not visible_candidate(lookup[key]):continue
            x,y=i%c*w,i//c*h
            tile=raw.crop((x,y,x+w,y+h))
            r=lookup[key]
            r["sweepColor"]=sweep_color(tile)
            if r["k"] in ("shape","bitmap"):
                if rectangular_outline(tile):
                    r["frameCandidate"]=True
                    r["frameBounds"]=preview_bounds(tile,r.get("previewRect"))
                    radius=rounded_corner_radius(tile)
                    if radius is not None:r["frameRadius"]=radius
                elif FRAME_NAME.search(r["n"]):
                    # A fill layer can be called "box" or "frame" in a PSD.
                    # Record the visual rejection so a name cannot override it later.
                    r["frameCandidate"]=False
            if r["k"] in ("shape","bitmap") and not r.get("frameCandidate") and linear_art(r):
                r["lineCandidate"]=True
                if r["k"]=="bitmap" and not r.get("flags"):
                    r["signalCandidate"]=True
            if (r["k"] in ("shape","bitmap") and not r.get("flags") and
                    WAVE_NAME.search(r["n"]) and not r.get("frameCandidate")):
                r["waveCandidate"]=True
            if (r["k"] in ("shape","bitmap") and not r.get("flags") and
                    ROTATE_NAME.search(r["n"])):
                r["rotatableCandidate"]=True
            if (r["k"]=="bitmap" and not r.get("flags") and ARROW_NAME.search(r["n"]) and
                    max(r["b"][2:])>=.065 and min(r["b"][2:])/max(r["b"][2:])<=.45):
                r["signalCandidate"]=True
            _,_,rw,rh=r["b"]
            if (r["k"] in ("shape","bitmap") and not r.get("frameCandidate") and
                    GLOW_NAME.search(r["n"]) and rw*rh>=.035 and max(rw,rh)>=.18):
                r["glowCandidate"]=True
                r["sweepDir"]=90 if rh>rw*1.25 else 0
            if not r.get("frameCandidate") and textured_surface(r,tile):
                r["surfaceCandidate"]=True
            if not tile.getbbox():
                r["flags"]=["empty"]
                r.pop("previewRect",None)
                continue
            r.pop("previewRect",None)
            # A changed arrowhead must invalidate template reuse even when all names and bounds match.
            r["ink"]=sha256(tile.tobytes()).hexdigest()[:16]
            art=tile.crop(tile.getbbox())
            light=ImageStat.Stat(art.convert("L"),art.getchannel('A')).mean[0]
            bg="#182435" if light>100 else "#C8D5E4"
            art.thumbnail((158,71),Image.Resampling.LANCZOS)
            card=Image.new("RGB",(176,119),"#101722")
            draw=ImageDraw.Draw(card)
            draw.rounded_rectangle((3,2,172,79),4,bg)
            card.paste(art,((176-art.width)//2,41-art.height//2),art)
            x,y,wid,ht=r["b"]
            label=r["n"].replace("\r"," ").replace("\n"," ")
            while draw.textlength(label,font=SM)>156:label=label[:-1]
            draw.text((7,81),f"#{key}",fill="#67F4D8",font=MD)
            draw.text((69,83),f"{(x+wid*.5)*100:.0f},{(y+ht*.5)*100:.0f}%",fill="#BDD0E4",font=SM)
            draw.rectangle((137,83,169,98),outline="#566A83")
            xx,yy=138+min(1,max(0,x+wid*.5))*30,84+min(1,max(0,y+ht*.5))*13
            draw.ellipse((xx-1,yy-1,xx+1,yy+1),fill="#FFCB72")
            draw.text((7,99),label,fill="#EEF4FC",font=SM)
            cards.append((r,card))
    # Group peers spatially without changing layer order in layers.json.
    cards.sort(key=lambda v:(v[0].get("g",""),round(v[0]["b"][1]*32),v[0]["b"][0]))
    result=[]
    for i in range(0,len(cards),42):
        batch=cards[i:i+42];cols=min(6,len(batch))
        board=Image.new("RGB",(176*cols,119*((len(batch)+cols-1)//cols)),"#101722")
        for j,(_,card) in enumerate(batch):
            board.paste(card,(j%cols*176,j//cols*119))
        path=page/f"elements-{1+i//42}.png"
        board.save(path);result.append(str(path))
    return result

SM,MD=font(12),font(14)
