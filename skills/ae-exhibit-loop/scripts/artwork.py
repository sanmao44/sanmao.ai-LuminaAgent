"""Read only layer tags, never image data. Small proofs come from AE."""
import struct
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont,ImageChops,ImageStat
from bridge import LoopError

def type_names(psd):
    with psd.open("rb") as f:
        end=psd.stat().st_size
        def num(size=4):
            raw=f.read(size)
            if len(raw)!=size: raise LoopError("PSD 图层记录不完整")
            return int.from_bytes(raw,"big")
        def skip(n):
            if f.tell()+n>end: raise LoopError("PSD 长度异常")
            f.seek(n,1)
        if f.read(6)!=b"8BPS\x00\x01": raise LoopError("需要分层 PSD")
        skip(16)
        if num(2) not in (8,16) or num(2)!=3: raise LoopError("请使用 8/16 位 RGB 分层 PSD")
        skip(num());skip(num())
        if not num() or not num():raise LoopError("未发现常规分层记录，请先在 PS 另存兼容分层稿。")
        n=abs(struct.unpack(">h",f.read(2))[0])
        if not 1<n<=10000: raise LoopError("图层数量异常或只有合并图")
        names=set()
        for _ in range(n):
            skip(16); skip(num(2)*6);skip(12)
            length=num();limit=f.tell()+length
            skip(num());skip(num())
            k=num(1);legacy=f.read(k).decode("gb18030","replace");skip((-k-1)%4)
            title=legacy;protect=False
            while f.tell()+12<=limit and f.read(4)==b"8BIM":
                tag=f.read(4);size=num();next_pos=f.tell()+size
                if next_pos>limit: raise LoopError("PSD 图层标记越界")
                if tag in (b"TySh",b"tySh"): protect=True
                if tag==b"luni" and size>=4:
                    count=num()
                    if count*2<=size-4 and count<2048:
                        title=f.read(2*count).decode("utf-16-be","replace").rstrip("\x00")
                f.seek(next_pos+(size%2))
            if protect: names.add(title)
            if limit>end: raise LoopError("PSD 记录越界")
            f.seek(limit)
        return sorted(names)

def picture(p):
    with Image.open(p) as im:
        canvas=Image.new("RGBA",im.size,(20,22,27,255))
        return Image.alpha_composite(canvas,im.convert("RGBA")).convert("RGB")

def font(size):
    try: return ImageFont.truetype("msyh.ttc",size)
    except OSError: return ImageFont.load_default(size=size)

def numbered(src,items,out):
    im=picture(src); draw=ImageDraw.Draw(im); w,h=im.size;used=[]
    for l in items:
        x,y,r,b=l["b"];x=int((x+r/2)*w);y=int((y+b/2)*h)
        label=str(l["id"]);width=10+9*len(label)
        left=max(1,min(w-width-1,x-width//2))
        for j in range(27):
            top=min(h-21,max(1,y-10+((j+1)//2)*21*(-1 if j%2 else 1)))
            if all(abs(t-top)>=20 or left+width<=a or left>=a+v for a,t,v in used):break
        else:continue
        used.append((left,top,width))
        draw.line((x,y,left+width//2,top+9),fill="#FFD66E")
        draw.rounded_rectangle((left,top,left+width,top+19),4,"#172435","#FFD66E")
        draw.text((left+4,top+1),label,font=font(13),fill="#FFE39B")
    im.save(out)

def proof(receipt,out):
    frames=[picture(p) for p in receipt['frames']]
    width,height=frames[0].size
    cols=2 if width>=height else 4
    scale=min(1,1600/(width*cols),1350/(height*((len(frames)+cols-1)//cols)))
    w,h=max(1,int(width*scale)),max(1,int(height*scale))
    sheet=Image.new("RGB",((w+4)*cols,(h+26)*((len(frames)+cols-1)//cols)),"#12151C")
    draw=ImageDraw.Draw(sheet)
    for i,(im,t) in enumerate(zip(frames,receipt["times"])):
        x,y=i%cols*(w+4),i//cols*(h+26)
        sheet.paste(im.resize((w,h),Image.Resampling.LANCZOS),(x,y))
        draw.text((x+6,y+h+2),f"{t:.3f} s",fill="#D1DBE4",font=font(13))
    sheet.save(out)
    def diff(a,b): return round(sum(ImageStat.Stat(ImageChops.difference(a,b)).mean)/3,6)
    return {"motion":max(diff(frames[0],f) for f in frames),"seamStep":diff(frames[0],frames[-1])}
