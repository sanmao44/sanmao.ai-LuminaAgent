"""Model-visible layer cards. No OCR or inference from file names is required."""
from hashlib import sha256
from PIL import Image,ImageDraw,ImageFont,ImageChops,ImageStat
from artwork import font
from plan import blocked

def element_cards(data,sheets,page):
    lookup={r["id"]:r for r in data["layers"]}
    cards=[]
    for sheet in sheets:
        w,h,c=(sheet[k] for k in ("w","h","cols"))
        with Image.open(sheet["file"]) as src:
            raw=src.convert("RGBA")
        for i,key in enumerate(sheet["ids"]):
            if not key or blocked(lookup[key]):continue
            x,y=i%c*w,i//c*h
            tile=raw.crop((x,y,x+w,y+h))
            r=lookup[key]
            if not tile.getbbox():
                r["flags"]=["empty"]
                continue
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
