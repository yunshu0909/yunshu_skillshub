"""Validate finished visuals and assemble the minimum public scene data for the viewer."""
from pathlib import Path
import math, re, json, base64, hashlib, struct, zlib
ASSETS = Path(__file__).resolve().parent.parent / "assets"

def require(test,why):
    if not test: raise ValueError(why)
def read_json(p):
    def unique(pairs):
        out={}
        for k,v in pairs:
            require(k not in out,"JSON 键名重复 "+k)
            out[k]=v
        return out
    return json.loads(Path(p).read_text(encoding="utf-8-sig"),object_pairs_hook=unique)
def ident(a):
    require(isinstance(a,str) and re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]{0,47}",a)
        and a not in ("constructor","prototype","toString"),f"请给对象设置英文短 ID，当前为 {a}")
    return a
def title(a,n=36):
    require(isinstance(a,str) and 0<len(a.strip())<=n and not re.search(r"[\x00-\x1f]",a),"名称为空、包含控制符或过长")
    return a.strip()
def num(a,low=-1e7,high=1e7):
    require(type(a) in (int,float) and math.isfinite(a) and low<=a<=high,f"数值 {a} 应在 {low} 至 {high} 之间")
    return a
def vec(a,sizes):
    require(isinstance(a,list) and len(a) in sizes,f"坐标长度应为 {sizes}，当前为 {a}")
    return [num(v) for v in a]
def lens(data,wide=False):
    v=vec(data,(1,2,3))
    if len(v)<2:v.append(-10)
    if len(v)<3:v.append(82)
    num(v[0],-360,360);num(v[1],-82,82);num(v[2],25,146 if wide else 112)
    return v

def opening(scene,width,height):
    """Match viewer.js setScale() and goal(0) for each poster, thumbnail and movie."""
    _,yaw,pitch,degrees=scene["views"][0]
    aspect=width/height
    portrait=max(0,min(1,(1.18-aspect)/.72))
    yaw+=scene["narrow"]*portrait
    pitch=max(-86,min(86,pitch-scene["down"]*portrait))
    wide=scene.get("projection")=="panini"
    natural=2*math.tan(math.radians(degrees/4)) if wide else math.tan(math.radians(degrees/2))
    scale=min(natural,math.tan(math.radians(scene["vp"]))*aspect)
    fov=math.degrees(4*math.atan(scale/2) if wide else 2*math.atan(scale))
    return yaw,pitch,min(degrees,fov)

def photo(path):
    """Validate intrinsic size, omit JPEG EXIF/COM and text chunks. Keep ICC and image data."""
    require(path.is_file() and path.stat().st_size<=96*1024**2,'缺少本地图片或图片太大 '+path.name)
    raw=path.read_bytes()
    require(16<len(raw)<=96*1024**2,"文件大小异常，先检查图片 "+path.name)
    w=h=0
    if raw.startswith(b'\x89PNG\r\n\x1a\n'):
        mime='image/png'
        i=8; keep=[raw[:8]]
        while i+12<=len(raw):
            size=struct.unpack('>I',raw[i:i+4])[0]
            key=raw[i+4:i+8];end=i+12+size
            require(end<=len(raw),"PNG 数据不完整")
            require(zlib.crc32(raw[i+4:end-4])==int.from_bytes(raw[end-4:end],"big"),"PNG 校验失败")
            require(key!=b'acTL',"请使用静态图片")
            if key==b'IHDR':w,h=struct.unpack(">II",raw[i+8:i+16])
            if key not in (b'eXIf',b'tEXt',b'zTXt',b'iTXt',b'tIME'):keep.append(raw[i:end])
            i=end
            if key==b'IEND':break
        require(keep[-1][4:8]==b'IEND' and any(b[4:8]==b'IDAT' for b in keep),'PNG 缺少结束标志')
    elif raw[:2]==b'\xff\xd8':
        mime='image/jpeg';i=2;keep=[raw[:2]]
        while i+4<=len(raw):
            require(raw[i]==255,"JPEG 文件损坏")
            if raw[i+1]==255:i+=1;continue
            marker=raw[i+1]
            if marker==218:
                require(raw.rfind(b'\xff\xd9')>=i,'JPEG 缺少结束标志')
                keep.append(raw[i:raw.rfind(b'\xff\xd9')+2]);break
            n=int.from_bytes(raw[i+2:i+4],"big")
            require(n>=2 and i+n+2<=len(raw),"JPEG 数据不完整")
            if marker in (192,193,194):h,w=struct.unpack(">HH",raw[i+5:i+9])
            if marker not in (225,237,254):keep.append(raw[i:i+n+2])
            i+=n+2
        require(keep[-1][:2]==b'\xff\xda',"JPEG 缺少图像数据")
    else:raise ValueError("请将选定效果图准备为本地 JPG 或 PNG。"+path.name)
    require(w and h and w*h<=100000000,"无法读取图片尺寸，或像素超限 "+path.name)
    return 'data:'+mime+';base64,'+base64.b64encode(b''.join(keep)).decode(),w,h

def local(base,src):
    require(isinstance(src,str) and src.strip() and not re.match(r"^[a-zA-Z][\w+.-]*://|^//",src),
            '缺少本地成品图片。请先完成效果图，再打包看房页。')
    return (base/Path(src).expanduser()).resolve()

def items(a,label,limit=100):
    require(isinstance(a,list) and len(a)<=limit,label+" 需要为数组，最多 "+str(limit)+" 项")
    return a

def get_map(data,indices,scenes):
    if not data:return None
    require(isinstance(data,dict),'map 应为对象')
    x,y,w,h=vec(data.get('box'),(4,))
    require(w>0 and h>0,"平面导航图范围无效")
    def coord(u,v):
        return [num(u,x,x+w),num(v,y,y+h)]
    floors=[];lines=[];pins=[]
    for f in items(data.get('floors',[]),'floors'):
        require(isinstance(f,list) and len(f)==2 and f[0] in ('interior','westfill','wetfill','balc'),'分区填色无效')
        poly=[coord(*vec(p,(2,))) for p in items(f[1],'多边形')]
        require(len(poly)>=3,'导航区域需要至少三个顶点')
        floors.append([f[0],poly])
    for seg in items(data.get('lines',[]),'lines',2048):
        require(isinstance(seg,list) and len(seg)==5 and seg[4] in ('wall','window'),'请只填写墙线和窗线，其他开口处留空')
        lines.append(coord(*seg[:2])+coord(*seg[2:4])+[seg[4]])
    for pin in items(data.get('pins',[]),'pins'):
        require(isinstance(pin,list) and len(pin) in (4,5),'导航点格式错误')
        u,v,key,label=pin[:4];n=pin[4] if len(pin)>4 else 0
        require(ident(key) in indices,'导航点未找到对应房间 '+str(key))
        views=scenes[indices[key]]["views"]
        require(type(n) is int and 0<=n<len(views) and len(views[n])==4,'导航点需要指向有效的本地视角')
        pins.append(coord(u,v)+[key,title(label,8),n])
    require(pins and (floors or lines),'导航图需要完整的分区或墙线，并包含定位点')
    return dict(box=[x,y,w,h],floors=floors,lines=lines,pins=pins)

def project(source,style=None):
    source=Path(source).resolve()
    spec=read_json(source)
    require(isinstance(spec,dict),"请提供一个项目对象")
    name=title(spec.get('title'),30)
    records=items(spec.get("scenes",spec.get("media",[])),'scenes')
    require(all(isinstance(s,dict) for s in records),'每个房间需要为对象')
    styles={ident(s['style']) for s in records if s.get("style")}
    selected=style or spec.get("selected")
    if len(styles)>1:require(selected,"请先在对话里确定一种风格")
    if style:require(styles,"当前项目没有带风格标签的图片")
    if styles and selected:
        require(selected in styles,"所选风格没有成品效果图")
        records=[s for s in records if not s.get('style') or s['style']==selected]
    require(records,"还没有可展示的效果图。先按户型出写实样张并确认，再做完整成片。")
    ids=[ident(s.get('id')) for s in records]
    indices={sid:i for i,sid in enumerate(ids)}
    require(len(ids)==len(indices) and "map" not in indices,"场景 ID 不能重复，或使用保留名称 map")
    assets={};scenes=[];loaded={};digests={};sizes={};warnings=[];files={}
    def read(src):
        path=local(source.parent,src)
        if path not in loaded:loaded[path]=photo(path)
        return loaded[path]
    def preview(src,small=True):
        if not src:return ''
        url,w,h=read(src)
        require(max(w,h)<=(1024 if small else 4096),'预览图过大，请使用缩略图或同一视角的封面')
        return url
    for sid,s in zip(ids,records):
        kind=s.get('kind','photo')
        require(kind in ('pano','photo'),'kind 只能是已验收的 pano 或普通效果图 photo')
        src=s.get('src')
        url,w,h=read(src)
        if kind=='pano':
            require(w==2*h and w>=4096,sid+" 需要真实 2:1 等距柱状全景，至少 4096×2048。请补齐细节，不能拉宽普通效果图或只改像素数。")
            if w<8192:warnings.append(sid+" 是 "+str(w)+" 像素宽的全景，请复核放大细节，勿称 8K。")
        else:
            require(min(w,h)>=600 and max(w,h)>=1200,sid+' 清晰度不足，不能用缩略图充当正式效果图。')
            require(not s.get('views') and not s.get('links'),sid+' 普通图仅支持平移和缩放。')
        digest=hashlib.sha256(url.encode('ascii')).hexdigest()
        key=digests.setdefault(digest,'s'+str(len(digests)))
        require(key not in sizes or sizes[key][2]==kind,'不能把同一张图片同时用作效果图和全景。')
        assets[key]=url
        sizes[key]=(w,h,kind)
        files[key]=local(source.parent,src)
        label=title(s.get('name'),18)
        r=dict(id=sid,name=label,title=title(s.get('title',label),18),kind=kind,asset=key,
               thumb=preview(s.get('thumb')),narrow=num(s.get('narrow',0),-180,180),
               down=num(s.get('down',2),-20,20),vp=num(s.get('vp',51),25,56),views=[],links=[])
        projection=s.get('projection','rectilinear')
        require(projection in ('rectilinear','panini'),'取景投影只能是 rectilinear 或 panini')
        wide=projection=='panini'
        if wide:
            require(kind=='pano','宽视角只用于全景')
            r["projection"]=projection
        views=items(s.get('views',[]),'views',16)
        if not views:views=[['全景' if kind=='pano' else '原图',*lens(s.get('eye',[0,-9,90]),wide)]]
        for i,v in enumerate(views):
            require(isinstance(v,list) and len(v) in (4,5),'每个视角需填名称、转向、俯仰、水平视角及可选的跳转场景')
            row=[title(v[0],12),*lens(v[1:4],wide)]
            if len(v)==5:
                require(i>0 and ident(v[4]) in indices and v[4]!=sid,'跳转目标无效或首屏不是本地视角')
                row.append(v[4])
            r['views'].append(row)
        for v in items(s.get('links',[]),'links',16):
            require(kind=='pano' and isinstance(v,list) and len(v)==4 and ident(v[0]) in indices and v[0]!=sid,'检查房间跳转点 '+sid)
            r['links'].append([v[0],num(v[1],-360,360),num(v[2],-85,85),title(v[3],10)])
        if len(records)>1 and not r['thumb']:warnings.append(sid+' 未附选房缩略图。')
        scenes.append(r)
    for i,s in enumerate(records):
        if not s.get('pair'):continue
        other=ident(s["pair"])
        require(other in indices and other!=ids[i],"未找到有效同屏视角 "+other)
        j=indices[other];a,b=scenes[i],scenes[j]
        if 'pair' in a:
            require(j in a['pair'],"一张图只能属于一组对照")
            continue
        require('pair' not in b and a["asset"]!=b["asset"] and a['kind']==b['kind']=='pano',"同屏只用于两张不同的、机位已对齐的全景")
        require(sizes[a['asset']]==sizes[b['asset']],"同屏全景尺寸不一致")
        require(a.get('projection')==b.get('projection'),'同屏全景投影不同，请统一取景。')
        a['pair']=b['pair']=[i,j]
        a['tag']=title(s.get("tag","方案一"),6)
        b['tag']=title(records[j].get("tag","方案二"),6)
        require(a['tag']!=b['tag'],'对照组的两个标签应当不同')
    for r in scenes:
        peers=[s for s in scenes if s['asset']==r['asset'] and s.get('projection')==r.get('projection')]
        r['closest']=min(s['views'][0][3] for s in peers)
        r['minVp']=min(s['vp'] for s in peers)
    # Count physical bedrooms only. An additional direction, a different label or a night
    # version of the same bedroom is never a separate sleeping space.
    bedrooms=items(spec.get('bedrooms',[]),'bedrooms',32)
    counts=set()
    for room in bedrooms:
        require(ident(room) in indices,'没有找到卧室对应的场景 '+str(room))
        s=scenes[indices[room]]
        group={scenes[i]['asset'] for i in s.get('pair',[indices[room]])}
        require(not group.intersection(counts),'多间卧室不可复用同一张素材或同一组昼夜对照')
        counts.update(group)
    if spec.get('delivery')=='panorama':
        require(all(s['kind']=='pano' for s in scenes),'全景交付中有普通照片，请先完成对应全景或单独交付静态样张。')
    require(spec.get('delivery') in (None,'panorama','gallery'),'delivery 只接受 panorama 或 gallery')
    require(type(spec.get('sample',False)) is bool,'sample 请使用布尔值')
    require(not (spec.get('sample') and spec.get('measured')),'样板户型不能标作实测')
    manifest=dict(title=name,scenes=scenes,map=get_map(spec.get("map"),indices,scenes))
    if spec.get('poster'):
        first=local(source.parent,spec["poster"])
        require(first not in files.values(),"开场图需要单独取景，不要直接使用全景条带。")
    return dict(manifest=manifest,assets=assets,files=files,sizes=sizes,warnings=warnings,
                sample=spec.get('sample',False),bedroomCount=len(bedrooms),
                poster=preview(spec.get("poster"),False),measured=spec.get("measured") is True,
                key=hashlib.sha256((''.join(digests)+name).encode()).hexdigest())
