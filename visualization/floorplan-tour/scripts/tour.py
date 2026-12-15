#!/usr/bin/env python3
"""Build one standalone, offline viewer from approved local images. No third-party dependencies."""
from pathlib import Path
import argparse, html, json, re, sys, subprocess, tempfile
sys.dont_write_bytecode=True
from project import ASSETS, project, require, photo, opening

def fresh(out,suffix):
    require(out and out.suffix.lower()==suffix,'文件名后缀应为 '+suffix)
    require(not out.exists() and not out.is_symlink(),'文件已存在，请换一个版本名 '+str(out))
    out.parent.mkdir(parents=True,exist_ok=True)

def manifest_string(manifest):
    return (json.dumps(manifest,ensure_ascii=False,separators=(',',':'),allow_nan=False)
            .replace("<","\\u003c").replace(">","\\u003e").replace("&","\\u0026"))

def previews(p,program):
    """Use the exact first lens of each sphere for a missing preview, never the flat 2:1 strip."""
    if program is None:return
    require(program.is_file(),'找不到取景工具，请检查 --lens')
    scenes=p["manifest"]["scenes"]
    with tempfile.TemporaryDirectory(prefix="previews-") as work:
        for i,s in enumerate(scenes):
            if s["kind"]!="pano":continue
            def project_view(width,height,role):
                dest=Path(work)/f"{i}-{role}.jpg"
                mode="wide-frame" if s.get("projection")=="panini" else "frame"
                command=[str(program.resolve()),mode,str(p["files"][s["asset"]]),str(dest),
                         *[str(n) for n in opening(s,width,height)],str(width),str(height)]
                subprocess.run(command,check=True)
                return photo(dest)[0]
            if len(scenes)>1 and not s['thumb']:
                s['thumb']=project_view(384,224,"thumb")
                p["warnings"]=[v for v in p["warnings"] if not v.startswith(s["id"]+" 未附")]
            if i==0 and not p["poster"]:
                p["poster"]=project_view(1920,1200,"cover")
                p["vertical"]=project_view(864,1872,"portrait")

def compose(p,out):
    def get(name):return (ASSETS/name).read_text(encoding="utf-8")
    template=get("tour.html")
    poster='<img id="poster" alt="" src="'+p["poster"]+'">' if p["poster"] else ''
    if poster and p.get("vertical"):
        poster=('<picture><source media="(max-aspect-ratio: 2/3)" srcset="'+
                p["vertical"]+'">'+poster+'</picture>')
    fields=dict(title=html.escape(p["manifest"]["title"]),css=get("tour.css"),
                notice="虚构样板 · 未实测" if p['sample'] else ("设计效果示意" if p["measured"] else "设计示意 · 未实测"),
                poster=poster,
                manifest=manifest_string(p["manifest"]),core=get("projection.js"),ui=get("viewer.js"))
    require(all("</script" not in fields[name].lower() for name in ("core","ui","manifest")),"脚本内容无效")
    # Stream large data blocks. A shared panorama is stored only once, even with many viewpoints.
    with out.open("x",encoding="utf-8",newline="\n") as dest:
        for i,part in enumerate(re.split(r"@@([a-z]+)@@",template)):
            if i%2==0:dest.write(part)
            elif part=="images":
                for key,url in p["assets"].items():
                    dest.write('<script type="application/octet-stream" id="img-'+key+'">')
                    dest.write(url)
                    dest.write('</script>\n')
            else:dest.write(fields[part])

def inspect(p):
    scenes=p['manifest']['scenes']
    if p['sample']:print('虚构样板户型 · 未实测')
    if p['bedroomCount']:print('独立卧室素材',p['bedroomCount'],'间，需逐间核对格局与家具。')
    print('共',len(scenes),'个看房入口，',len(p['assets']),'张独立图片，',
          sum('pair' in r for r in scenes)//2,'组同屏对照')
    for key,(w,h,kind) in p['sizes'].items():
        print(f"{key}  {w}×{h}  {kind}  "+" / ".join(r['title'] for r in scenes if r["asset"]==key))
    for warning in p["warnings"]:print("提示  "+warning,file=sys.stderr)

def main():
    cli=argparse.ArgumentParser(description='把已确认的效果图打包为离线看房页')
    tools=cli.add_subparsers(dest='command',required=True)
    for k in ("check","html"):
        action=tools.add_parser(k)
        action.add_argument('source',type=Path)
        action.add_argument('--style',help='旧项目有多套素材时，只输出已选定的一套')
        action.add_argument('--expect-bedrooms',type=int,help='核对实际独立卧室数，避免把昼夜或多个方向算成额外卧室')
        if k=='html':
            action.add_argument('-o','--out',type=Path,required=True)
            action.add_argument('--lens',type=Path,help='按全景的开场角度生成缺少的封面与缩略图')
    a=cli.parse_args()
    if a.command=='html':fresh(a.out,'.html')
    p=project(a.source,a.style)
    if a.expect_bedrooms is not None:
        require(a.expect_bedrooms>0 and a.expect_bedrooms==p["bedroomCount"],
                "独立卧室数不符，请逐间核对 bedrooms 和用户指定的居室数。")
    if a.command=='html':previews(p,a.lens)
    inspect(p)
    if a.command=='html':
        compose(p,a.out)
        print(str(a.out.absolute()),f"{a.out.stat().st_size/2**20:.1f} MiB")

if __name__=='__main__':
    try:main()
    except (OSError,ValueError,KeyError,TypeError,IndexError,subprocess.CalledProcessError) as exc:sys.exit('无法出片，'+str(exc))
