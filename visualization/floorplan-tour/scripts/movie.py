#!/usr/bin/env python3
"""Produce a separate, opt-in film. Never inject the player, audio, or camera code in the HTML."""
from pathlib import Path
import sys, argparse, json, re, subprocess, shutil, tempfile, math
sys.dont_write_bytecode=True
from project import project, require, opening
from tour import fresh

def tool(name):
    path=shutil.which(name)
    if not path:raise ValueError("缺少本地命令 "+name)
    return path

def verify(file,expected=None,with_audio=None):
    info=json.loads(subprocess.check_output([tool('ffprobe'),'-v','error','-show_format','-show_streams','-of','json',str(file)]))
    videos=[s for s in info['streams'] if s['codec_type']=='video']
    audios=[s for s in info['streams'] if s['codec_type']=='audio']
    require(len(videos)==1 and len(audios)<=1,'音视频流数量异常')
    v=videos[0];w=v["width"];h=v["height"]
    require(v["codec_name"]=='h264' and v['pix_fmt']=='yuv420p' and w<=1920 and h<=1080 and w%2==0 and h%2==0,'请复核视频编码、尺寸和色彩格式')
    require(float(v['start_time'])==0,'视频起始时间异常')
    vt=float(v['duration'])
    if expected:
        W,H,F,N=expected
        require((w,h)==(W,H) and int(v['nb_frames'])==N and abs(vt-N/F)<.002,'帧数、尺寸或时长不符')
    if with_audio is not None:require(bool(audios)==with_audio,'配乐状态与要求不一致')
    if audios:
        a=audios[0]
        require(a['codec_name']=='aac' and a['channels']==2 and int(a['sample_rate'])==48000,'音频不是 48k 双声道 AAC')
        require(abs(float(a['duration'])-vt)<.04 and abs(float(a['start_time']))<.04,'音画时长或起点不一致')
    base=[tool('ffmpeg'),'-nostdin','-hide_banner','-xerror','-i',str(file),'-map','0:v:0','-map','0:a:0?']
    if audios:base+=['-af','volumedetect']
    d=subprocess.run(base+['-f','null','-'],stderr=subprocess.PIPE,check=True)
    if audios:
        m=re.search(rb'max_volume: ([^ ]+) dB',d.stderr)
        require(m and -50<float(m[1])<0,'音频过弱、削波或缺少音量数据')
    with Path(file).open('rb') as f:hdr=f.read(65536)
    require(hdr.find(b'moov')>=0 and (b'mdat' not in hdr or hdr.find(b'moov')<hdr.find(b'mdat')),'缺少网页快速起播头')
    print(f'整片解码通过 {w}×{h}，{vt:.3f} 秒，'+('含双声道配乐' if audios else '静音'),flush=True)

def score(p,a,sec,here):
    src=a.music
    if src is None:
        src=here/'score.wav'
        shape=a.palette
        seed=(int(p["key"][:8],16)+a.seed)%4294967296
        subprocess.run([tool('node'),str(Path(__file__).resolve().with_name('score.cjs')),str(src),str(sec),shape,str(seed)],check=True)
    cmd=[tool('ffmpeg'),'-nostdin','-hide_banner','-n']
    filters='highpass=f=30,bass=g=-1:f=93,treble=g=1.9:f=3350'
    if a.music:
        cmd+=['-stream_loop','-1']
        filters+=',afade=t=in:d=0.15,afade=t=out:st='+str(max(.1,sec-1.2))+':d=1.2'
    cmd+=['-i',str(src),'-map','0:a:0','-vn','-map_metadata','-1','-map_chapters','-1']
    filters='atrim=duration='+str(sec)+',asetpts=N/SR/TB,'+filters
    target='loudnorm=I=-15.5:LRA=9:TP=-2'
    meter=subprocess.run(cmd+['-af',filters+','+target+':print_format=json','-f','null','-'],stderr=subprocess.PIPE,check=True)
    report=meter.stderr.decode(errors='replace')
    data=json.loads(report[report.rindex('{'):report.rindex('}')+1])
    require(math.isfinite(float(data['input_i'])),'无法获取音乐响度，检查音源是否静音')
    gain=min(-15.5-float(data['input_i']),-2.3-float(data['input_tp']))
    if gain+float(data['input_i'])>=-18:
        chain=filters+',volume='+str(round(gain,3))+'dB'
    else:chain=filters+','+target
    dst=here/'audio.m4a'
    subprocess.run(cmd+['-v','error','-af',chain,'-ar','48000','-ac','2','-c:a','aac','-profile:a','aac_low',
                        '-b:a','256k','-t',str(sec),'-movflags','+faststart',str(dst)],check=True)
    return dst

def produce(p,a):
    fresh(a.out,'.mp4')
    require(a.lens.is_file(),"请先在工作目录编译球面取景工具")
    if a.music:require(a.music.is_file(),"找不到已授权的本地音频文件")
    match=re.fullmatch(r"(\d+)x(\d+)",a.size)
    require(match,'请用 1920x1080 这样的格式指定尺寸')
    w,h=map(int,match.groups())
    require(160<=w<=1920 and 90<=h<=1080 and w%2==0 and h%2==0,'宽高必须为偶数，宽不超过 1920，高不超过 1080')
    require(math.isfinite(a.seconds) and 2<=a.seconds<=600,"片长应在 2 到 600 秒之间")
    scenes=p['manifest']['scenes']
    if a.route:
        byid={s['id']:s for s in scenes}
        order=[i.strip() for i in a.route.split(',')]
        require(all(i in byid for i in order),"检查路线中的场景 ID")
        scenes=[byid[i] for i in order]
    require(all(s['kind']=='pano' for s in scenes),'自动运镜仅适用于真实全景。请用 --route 指定全景站点。')
    fps=a.fps;frames=int(round(a.seconds*fps));seconds=frames/fps
    require(frames>=len(scenes)*fps*1.5,'每站至少留 1.5 秒，请减少站点或延长时长')
    with tempfile.TemporaryDirectory(prefix='movie-',dir=str(a.out.parent)) as tmp:
        here=Path(tmp)
        audio=score(p,a,seconds,here) if not a.silent else None
        target=here/'movie.mp4'
        cmd=[tool('ffmpeg'),'-hide_banner','-nostdin','-v','error','-n','-f','rawvideo','-pix_fmt','rgb24',
             '-s:v',a.size,'-r',str(fps),'-i','pipe:0']
        if audio:cmd+=['-i',str(audio),'-map','0:v:0','-map','1:a:0','-c:a','copy']
        cmd+=['-map_metadata','-1','-map_chapters','-1','-c:v','libx264','-crf','16','-preset','medium',
              '-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p','-color_range','tv',
              '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-movflags','+faststart',str(target)]
        with subprocess.Popen(cmd,stdin=subprocess.PIPE) as encode:
            try:
                for i,s in enumerate(scenes):
                    count=round(frames*(i+1)/len(scenes))-round(frames*i/len(scenes))
                    yaw,pitch,hfov=opening(s,w,h)
                    wide=s.get("projection")=="panini"
                    pan=min(10.,count/fps*1.98,hfov*.14)*(1 if i%2==0 else -1)
                    print(f"{i+1}/{len(scenes)}  {s['title']}  {count} 帧",flush=True)
                    subprocess.run([str(a.lens.resolve()),'wide-film' if wide else 'film',str(p['files'][s['asset']]),str(w),str(h),str(count),
                                    str(yaw),str(pitch),str(hfov),str(pan)],stdout=encode.stdin,check=True)
            finally:
                encode.stdin.close()
            require(encode.wait()==0,'视频编码失败')
        verify(target,(w,h,fps,frames),not a.silent)
        with target.open('rb') as source,a.out.open('xb') as dest:shutil.copyfileobj(source,dest)
    print(a.out.absolute())

def main():
    cli=argparse.ArgumentParser(description="按已确认的全景单独生成配乐短片")
    subs=cli.add_subparsers(dest='command',required=True)
    check=subs.add_parser('verify')
    check.add_argument('source',type=Path)
    movie=subs.add_parser('video')
    movie.add_argument('source',type=Path)
    movie.add_argument('-o','--out',type=Path,required=True)
    movie.add_argument('--lens',type=Path,required=True)
    movie.add_argument('--route')
    movie.add_argument('--style')
    movie.add_argument('--size',default='1920x1080')
    movie.add_argument('--seconds',default=40,type=float)
    movie.add_argument('--fps',default=30,type=int,choices=[24,25,30])
    music=movie.add_mutually_exclusive_group()
    music.add_argument('--silent',action='store_true')
    music.add_argument('--music',type=Path)
    movie.add_argument('--palette',choices=['vintage','soft','linear'],default='soft')
    movie.add_argument('--seed',default=17,type=int)
    a=cli.parse_args()
    if a.command=='verify':verify(a.source)
    else:produce(project(a.source,a.style),a)

if __name__=='__main__':
    try:main()
    except (OSError,ValueError,KeyError,TypeError,IndexError,subprocess.CalledProcessError) as exc:
        sys.exit("视频未通过，"+str(exc))
