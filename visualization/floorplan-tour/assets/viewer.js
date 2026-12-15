const el=id=>document.getElementById(id)
const {title,scenes,map}=JSON.parse(el('manifest').textContent)
const container=el('space'),atlas=el('atlas'),still=el('still')
const prefs=window.matchMedia('(prefers-reduced-motion:reduce)')
const pointers=new Map(),zoomText=el('zoom'),entries=[],pins=[]
const lookup=new Map(scenes.map((s,i)=>[s.id,i]))
const svgNS='http://www.w3.org/2000/svg'
function shape(tag,attrs){
  const node=document.createElementNS(svgNS,tag)
  for(const [name,value] of Object.entries(attrs))node.setAttribute(name,value)
  return node
}
function icon(id){
  const node=shape('svg',{'aria-hidden':'true'})
  node.append(shape('use',{href:'#'+id}));return node
}
function button(parent,cls,text,fn,symbol){
  const b=document.createElement('button')
  b.type='button';b.className=cls
  if(symbol)b.append(icon(symbol))
  b.append(text);b.onclick=fn;parent.append(b);return b
}
let canvas=el('view'),renderer=null,loaded=new Map(),ready=false,awaiting=false,lastMove=-1e4
let slider=.5,split=false,clean=false,holdingLine=null,chosen=0,index=0,poses=[],poseButtons=[],spots=[]
let width=1,height=1,base=1,maxT=1,minT=.2,dxPhoto=0,dyPhoto=0
let yaw=0,pitch=0,t=1,busy=false,wish=null,failed=null,tipDelay,restore,anim=0
const R=()=>scenes[index]
const isPhoto=()=>R().kind==='photo'
const portrait=()=>limit((1.18-width/height)/.72,0,1)
function setupRooms(){
  el('rooms').hidden=el('stepper').hidden=scenes.length===1
  const gallery=el('gallery')
  gallery.classList.toggle('odd',scenes.length>2&&scenes.length%2===1)
  gallery.classList.toggle('thirds',scenes.length>=6&&scenes.length%3===0&&scenes.every(s=>s.title.length<=6))
  scenes.forEach((s,i)=>{
    const b=button(gallery,'room',s.title,()=>openRoom(i))
    if(s.thumb){
      const thumb=new Image();thumb.alt='';thumb.src=s.thumb;b.prepend(thumb)
    }
    entries.push(b)
  })
  if(!map){atlas.classList.add('compact');return}
  const [x,y,w,h]=map.box,svg=document.querySelector('.map-skin'),host=svg.parentElement
  el('map').hidden=false
  host.style.aspectRatio=w+'/'+h
  host.style.setProperty('--max-map',Math.min(365,420*w/h)+'px')
  svg.setAttribute('viewBox',map.box.join(' '))
  for(const [fill,points] of map.floors)svg.append(shape('polygon',{class:fill,points:points.map(p=>p.join(',')).join(' ')}))
  for(const [x1,y1,x2,y2,kind] of map.lines){
    const line=cls=>svg.append(shape('line',{x1,y1,x2,y2,class:cls}))
    line('walls')
    if(kind==='window'){line('glazing');line('fine')}
  }
  for(const [u,v,target,name,view] of map.pins){
    const where=lookup.get(target)
    const b=button(el('mapPins'),'pin'+(name.length>2?' small':''),name,()=>openRoom(where,false,view))
    b.style.left=(u-x)/w*100+'%';b.style.top=(v-y)/h*100+'%'
    pins.push({b,where,view})
  }
}
function markRooms(){
  entries.forEach((b,i)=>b.setAttribute('aria-current',String(i===index)))
  const group=R().pair||[index]
  const marked=pins.find(p=>group.includes(p.where)&&p.view===chosen)||pins.find(p=>group.includes(p.where))
  pins.forEach(p=>p.b.setAttribute('aria-current',String(p===marked)))
}
function openAtlas(){
  if(scenes.length<2)return
  stop();tip('');markRooms();atlas.showModal();atlas.scrollTop=0
}
el('closeAtlas').onclick=()=>atlas.close()
atlas.onclick=e=>{
  if(e.target!==atlas)return
  const box=atlas.getBoundingClientRect()
  if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)atlas.close()
}
function selectScene(i){
  index=i
  const s=R()
  poses=s.views.map(v=>v.slice(1,4))
  el('name').textContent=s.name;el('format').textContent=isPhoto()?'效果图':'360°'
  el('view').setAttribute('aria-label',s.title+'全景。拖动或用方向键转动，滚轮或双指缩放。')
  still.setAttribute('aria-label',s.title+'效果图。滚轮或双指缩放，拖动查看细节。')
  el('miniImg').parentElement.hidden=!s.thumb
  el('rooms').classList.toggle('simple',!s.thumb)
  if(s.thumb)el('miniImg').src=s.thumb
  el('nextName').textContent=scenes[(i+1)%scenes.length].title
  el('next').title='下一站，'+el('nextName').textContent
  el('previous').title='上一站，'+scenes[(i+scenes.length-1)%scenes.length].title
  el('pairs').hidden=!s.pair
  if(s.pair){
    s.pair.forEach((n,k)=>{
      const b=el(k?'pairB':'pairA'),name=scenes[n].tag
      b.replaceChildren()
      if(name==='白天'||name==='夜景')b.append(icon(name==='夜景'?'moon':'sun'))
      b.append(name);el(k?'rightTag':'leftTag').textContent=name
    })
    el('grip').setAttribute('aria-label','同屏比较'+s.pair.map(n=>scenes[n].tag).join('和'))
  }
  el('places').replaceChildren();poseButtons=[]
  el('places').hidden=isPhoto()||s.views.length<=1
  s.views.forEach(([name,a,p,f,target],n)=>{
    poseButtons.push(button(el('places'),'',name,()=>target?openRoom(lookup.get(target)):jump(n),n===0?'globe':''))
  })
  el('spots').replaceChildren()
  spots=s.links.map(([target,angle,elevation,name])=>{
    const b=button(el('spots'),'spot glass',name,()=>openRoom(lookup.get(target)),'route')
    b.setAttribute('aria-label','去'+name);b.hidden=true
    return {b,a:angle*DEG,p:elevation*DEG}
  })
  document.title=s.title+' · '+title
  markRooms()
}
function tip(str,time=3500){
  clearTimeout(tipDelay)
  el('hint').hidden=!str
  el('hint').textContent=str
  if(str)tipDelay=setTimeout(()=>{el('hint').hidden=true},time)
}
function active(i){
  chosen=i
  poseButtons.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)))
}
const wide=()=>R().projection==='panini'
const toLens=degrees=>wide()?2*Math.tan(degrees*DEG/4):Math.tan(degrees*DEG/2)
const azimuth=x=>wide()?2*Math.atan(x/2):Math.atan(x)
function goal(i){
  let [a,p,f]=poses[i]
  const narrow=portrait()
  if(i===0){
    a+=narrow*(R().narrow||0)
    p=limit(p-narrow*R().down,-86,86)
  }
  const mult=toLens(f)/toLens(poses[0][2])
  return [a*DEG,p*DEG,limit(base*mult*(i===0?1:1+.13*narrow),minT,maxT)]
}
function setScale(){
  if(isPhoto()){base=maxT=1;minT=.20;return}
  const aspect=width/height
  const natural=toLens(poses[0][2])
  base=Math.min(natural,Math.tan(R().vp*DEG)*aspect)
  maxT=Math.min(Math.tan(56*DEG),Math.tan(56*DEG)*aspect)
  const sharedMinimum=Math.min(base,toLens(R().closest||poses[0][2]),Math.tan(R().minVp*DEG)*aspect)
  minT=Math.min(base,Math.max(.112,sharedMinimum/3.6))
}
function measure(){
  const prev=base
  width=container.clientWidth||window.innerWidth||1280
  height=container.clientHeight||window.innerHeight||800
  setScale()
  if(isPhoto()){t=limit(t,minT,maxT);return}
  if(chosen>=0){[yaw,pitch,t]=goal(chosen)}
  else t=limit(t*base/prev,minT,maxT)
}
function camera(){
  const fov=2*Math.atan(t),n=limit((Math.abs(pitch)/DEG-12)/30,0,1)
  const lean=Math.max(.18+.82*n*n*(3-2*n),.85*limit((1.22-width/height)/.72,0,1))
  return {yaw,pitch,fov,lean,panini:wide(),divider:split?slider:0}
}
function updateSpots(){
  const cam=camera(),op=cam.pitch*cam.lean,c=Math.cos(op),s=Math.sin(op),shift=Math.tan(cam.pitch-op)
  const unit=width/(2*t),taken=[]
  for(const spot of spots){
    const {a,p,b}=spot,da=a-yaw,f=Math.cos(da)*Math.cos(p),z=c*f+s*Math.sin(p)
    if(z<=.05||split||clean||anim||(chosen>0&&R().views[chosen]?.[0]!=='门口')||t<base*.43){b.hidden=true;continue}
    const side=Math.sin(da)*Math.cos(p)
    const denom=cam.panini?(z+Math.hypot(z,side))*.5:z
    const x=width*.5+unit*side/denom
    const y=height*.5-unit*((c*Math.sin(p)-s*f)/denom-shift)
    const bottom=height<=520?70:width<=695?167:122
    if(x<57||x>width-86||y<(height<=520?78:128)||y>height-bottom||taken.some(([u,v])=>Math.abs(u-x)<110&&Math.abs(v-y)<44)){
      b.hidden=true;continue
    }
    taken.push([x,y]);b.hidden=false
    b.style.transform='translate3d('+Math.round(x)+'px,'+Math.round(y)+'px,0) translate(-50%,-50%)'
  }
}
function updateHud(){
  const value=(base/t).toFixed(1)+'×'
  if(zoomText.textContent!==value)zoomText.textContent=value
  el('minus').disabled=t>=maxT-1e-5
  el('plus').disabled=t<=minT+1e-5
  if(R().pair){
    el('pairA').setAttribute('aria-pressed',String(!split&&R().pair[0]===index))
    el('pairB').setAttribute('aria-pressed',String(!split&&R().pair[1]===index))
    el('pairSplit').setAttribute('aria-pressed',String(split))
  }
  el('compare').hidden=!split
  if(split){
    el('compare').style.setProperty('--cut',slider*100+'%')
    el('grip').setAttribute('aria-valuenow',String(Math.round(slider*100)))
    el('rightTag').style.visibility=(1-slider)*width<90?'hidden':'visible'
    el('leftTag').style.visibility=slider*width<110?'hidden':'visible'
  }
  updateSpots()
}
function adjust(){
  const hardware=renderer.hardware
  const moving=performance.now()-lastMove<130
  const budget=hardware?12200000:moving?980000:4200000
  const scale=Math.min(limit(window.devicePixelRatio||1,1,2.5),Math.sqrt(budget/(width*height)),renderer.maxSide/Math.max(width,height))
  const W=Math.max(1,Math.round(width*scale)),H=Math.max(1,Math.round(height*scale))
  if(canvas.width!==W)canvas.width=W
  if(canvas.height!==H)canvas.height=H
}

function drawPhoto(){
  const img=loaded.get(R().asset)
  const scale=Math.min(limit(window.devicePixelRatio||1,1,2.5),Math.sqrt(12000000/(width*height)),8192/Math.max(width,height))
  const W=Math.max(1,Math.round(width*scale)),H=Math.max(1,Math.round(height*scale))
  if(still.width!==W)still.width=W
  if(still.height!==H)still.height=H
  const ctx=still.getContext('2d',{alpha:false})
  const fit=Math.min(width/img.naturalWidth,height/img.naturalHeight)/t
  const w=fit*img.naturalWidth,h=fit*img.naturalHeight
  const mx=Math.max(0,(w-width)/2),my=Math.max(0,(h-height)/2)
  dxPhoto=limit(dxPhoto,-mx,mx);dyPhoto=limit(dyPhoto,-my,my)
  ctx.fillStyle='#1d1814';ctx.fillRect(0,0,W,H)
  ctx.imageSmoothingQuality='high'
  ctx.drawImage(img,((width-w)/2+dxPhoto)*scale,((height-h)/2+dyPhoto)*scale,w*scale,h*scale)
}
function failure(error){
  el('loading').hidden=true;el('error').hidden=false
  el('curtain').classList.remove('active')
  console.warn('视角未就绪',error.message)
}
function fallback(){
  const next=canvas.cloneNode(false)
  canvas.replaceWith(next);canvas=next;bindView(canvas)
  renderer=onCPU(canvas)
}
function textures(){
  if(!renderer){
    try{
      renderer=onGPU(canvas)
      canvas.addEventListener('webglcontextlost',e=>{
        e.preventDefault()
        if(e.target!==canvas)return
        fallback()
        if(!isPhoto()&&loaded.size){textures();refresh()}
      })
    }catch(e){fallback()}
  }
  const left=split?loaded.get(scenes[R().pair[0]].asset):null
  const right=loaded.get(split?scenes[R().pair[1]].asset:R().asset)
  try{renderer.set(left,right)}catch(e){
    if(!renderer.hardware)throw e
    fallback();renderer.set(left,right)
  }
}
function draw(){
  awaiting=false
  if(!loaded.has(R().asset))return
  try{
    updateHud()
    if(isPhoto())drawPhoto()
    else{
      adjust()
      try{renderer.draw(camera())}catch(err){
        if(!renderer.hardware)throw err
        fallback();textures();adjust();renderer.draw(camera())
      }
    }
    ready=true
    if(el('poster'))el('poster').hidden=true
    canvas.hidden=isPhoto();still.hidden=!isPhoto()
  }catch(e){failure(e)}
}
function refresh(motion=false){
  if(motion){
    lastMove=performance.now()
    if(renderer&&!renderer.hardware){
      clearTimeout(restore)
      restore=setTimeout(()=>{lastMove=-1e3;refresh()},150)
    }
  }
  if(!awaiting){awaiting=true;requestAnimationFrame(draw)}
}
function stop(){if(anim){cancelAnimationFrame(anim);anim=0}}
function jump(i,now=false){
  stop();active(i);tip('')
  if(isPhoto()){dxPhoto=dyPhoto=0;t=1;refresh();return}
  const [a,b,c]=goal(i),da=wrapAngle(a-yaw),p0=pitch,y0=yaw,t0=t
  if(now||(prefs&&prefs.matches)||!ready){
    yaw=a;pitch=b;t=c;refresh();return
  }
  const start=performance.now(),duration=380+Math.abs(da)*230
  function step(stamp){
    const v=limit((stamp-start)/duration,0,1),s=v*v*(3-2*v)
    yaw=wrapAngle(y0+da*s);pitch=p0+(b-p0)*s;t=t0+(c-t0)*s
    if(v<1)anim=requestAnimationFrame(step)
    else{anim=0;yaw=a;pitch=b;t=c}
    refresh(v<1)
  }
  anim=requestAnimationFrame(step)
}
function zoomBy(factor,x=width/2,y=height/2){
  stop();active(-1)
  const nx=(x-width/2)*2/width,ny=(height/2-y)*2/width
  const next=limit(t/factor,minT,maxT)
  if(t===next)return
  if(isPhoto()){
    const u=x-width/2,v=y-height/2
    dxPhoto=u-(u-dxPhoto)*t/next;dyPhoto=v-(v-dyPhoto)*t/next;t=next;refresh(true);return
  }
  const elevation=v=>Math.atan(ny*v/(wide()?1+nx*nx*v*v/4:1))
  yaw=wrapAngle(yaw+azimuth(nx*t)-azimuth(nx*next))
  pitch=limit(pitch+elevation(t)-elevation(next),-halfPi,halfPi)
  t=next;refresh(true)
}
function pan(dx,dy){
  if(!dx&&!dy)return
  stop();active(-1)
  if(isPhoto()){dxPhoto+=dx;dyPhoto+=dy;refresh(true);return}
  const scale=2*azimuth(t)*1.12/width
  yaw=wrapAngle(yaw-dx*scale)
  pitch=limit(pitch+dy*scale,-halfPi,halfPi)
  refresh(true)
}

function hideTools(to){
  if(to&&(split||busy))openRoom(index,true,chosen)
  if(to&&atlas.open)atlas.close()
  clean=to;document.body.classList.toggle('clean',to);el('unhide').hidden=!to
  tip('');refresh()
}
function fingerDistance(){
  const [u,v]=Array.from(pointers.values())
  return Math.max(3,Math.hypot(u.x-v.x,u.y-v.y))
}
function bindView(canvas){
  canvas.onpointerdown=e=>{
    if(!ready)return
    if(e.button>0||holdingLine!==null)return
    e.preventDefault();tip('');stop()
    canvas.setPointerCapture?.(e.pointerId)
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
    canvas.focus?.({preventScroll:true})
  }
  canvas.onpointermove=e=>{
    const old=pointers.get(e.pointerId)
    if(!old)return
    const d=pointers.size===2?fingerDistance():0
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
    if(d){
      const [a,b]=Array.from(pointers.values())
      zoomBy(fingerDistance()/d,(a.x+b.x)/2,(a.y+b.y)/2)
    }
    else if(pointers.size===1)pan(e.clientX-old.x,e.clientY-old.y)
  }
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
    pointers.delete(e.pointerId)
    if(!pointers.size){lastMove=-1e3;refresh()}
  }
  canvas.ondblclick=e=>{e.preventDefault();hideTools(!clean)}
  canvas.addEventListener('wheel',e=>{
    if(!ready)return
    e.preventDefault();tip('')
    const n=(e.deltaMode===1?15:e.deltaMode===2?height:1)*e.deltaY
    zoomBy(Math.exp(limit(-n*.0015,-.26,.26)),e.clientX,e.clientY)
  },{passive:false})
}
function setSplit(f){slider=limit(f,.03,.97);refresh(true)}
const line=el('line')
line.onpointerdown=e=>{
  if(holdingLine!==null||pointers.size)return
  tip('');e.preventDefault();holdingLine=e.pointerId
  line.setPointerCapture?.(e.pointerId);setSplit(e.clientX/width)
}
line.onpointermove=e=>{if(e.pointerId===holdingLine)setSplit(e.clientX/width)}
line.onpointerup=line.onpointercancel=line.onlostpointercapture=e=>{
  if(e.pointerId===holdingLine){holdingLine=null;lastMove=-1e3;refresh()}
}
el('grip').onkeydown=e=>{
  if(['ArrowRight','ArrowLeft','Home','End'].includes(e.key)){
    e.preventDefault();e.stopPropagation()
    setSplit(e.key==='Home'?0:e.key==='End'?1:slider+(e.key==='ArrowRight' ? .025 : -.025))
  }
}

function decode(key){
  if(loaded.has(key))return Promise.resolve(loaded.get(key))
  const img=new Image()
  img.decoding='async'
  return new Promise((resolve,reject)=>{
    img.onload=()=>resolve(img)
    img.onerror=()=>reject(new Error('无法解码图片'))
    img.src=el('img-'+key).textContent
  })
}
async function change(){
  if(busy)return
  busy=true
  while(wish){
    const request=wish;wish=null
    const {target,pose,preserve,compare}=request,r=scenes[target]
    const same=ready&&loaded.has(r.asset)&&r.asset===R().asset
    stop();pointers.clear();holdingLine=null;tip('');failed=null;el('error').hidden=true
    el('pairSplit').setAttribute('aria-busy',String(compare))
    const showLoading=()=>{
      if(ready)el('curtain').classList.add('active')
      el('loading').textContent='正在打开'+r.title;el('loading').hidden=false
    }
    const timer=setTimeout(showLoading,240)
    if(!ready&&!el('poster'))showLoading()
    try{
      const keys=compare?r.pair.map(i=>scenes[i].asset):[r.asset]
      const images=new Map()
      for(const key of keys){
        images.set(key,await decode(key))
        if(wish)break
      }
      if(wish)continue
      const was=[yaw,pitch,t],first=!ready
      const changed=compare!==split||!same||!renderer
      loaded=images
      if(compare)slider=.5
      split=compare
      selectScene(target)
      if(first)measure();else setScale()
      if(isPhoto()){
        if(renderer)renderer.release()
      }else if(changed)textures()
      if(preserve&&!first){
        yaw=was[0];pitch=was[1];t=limit(was[2],minT,maxT)
        active(pose>=0&&pose<poses.length?pose:-1)
      }else jump(pose>=0&&pose<poses.length?pose:0,!same||first)
      lastMove=-1e3;draw()
    }catch(e){
      failed=request;failure(e)
    }finally{
      clearTimeout(timer)
      el('loading').hidden=true;el('curtain').classList.remove('active')
      el('pairSplit').setAttribute('aria-busy','false')
    }
  }
  busy=false
}
function openRoom(target,preserve=false,pose=0,compare=false){
  if(atlas.open)atlas.close()
  target=(target+scenes.length)%scenes.length
  wish={target,preserve,pose,compare}
  return change()
}
function savePicture(){
  if(!ready||busy)return
  tip('');stop();lastMove=-1e3;draw()
  const file=(title+'-'+R().title+(split?'-同屏':'')).replace(/[\\/:*?"<>|]/g,'-')+'.jpg'
  try{
    const frame=isPhoto()?still:canvas
    frame.toBlob(blob=>{
      if(!blob){tip('保存失败，可以用系统截屏');return}
      const url=URL.createObjectURL(blob),a=document.createElement('a')
      a.download=file;a.href=url;document.body.append(a);a.click();a.remove()
      setTimeout(()=>URL.revokeObjectURL(url),20000)
    },'image/jpeg',.97)
  }catch(e){tip('当前浏览器不支持保存，可以用系统截屏')}
}
const root=document.documentElement
const fullscreen=()=>document.fullscreenElement||document.webkitFullscreenElement
async function full(){
  try{
    if(fullscreen())await (document.exitFullscreen||document.webkitExitFullscreen).call(document)
    else await (root.requestFullscreen||root.webkitRequestFullscreen).call(root)
  }catch(e){tip('可点眼睛图标隐藏工具栏')}
}
function syncFull(){
  const on=!!fullscreen()
  el('fullIcon').setAttribute('href',on?'#contract':'#expand')
  el('full').setAttribute('aria-label',on?'退出全屏':'全屏')
  el('full').title=on?'退出全屏 (F)':'全屏 (F)'
}
if(!root.requestFullscreen&&!root.webkitRequestFullscreen)el('full').hidden=true
else el('full').onclick=full
document.addEventListener('fullscreenchange',syncFull)
document.addEventListener('webkitfullscreenchange',syncFull)
el('rooms').onclick=openAtlas
el('hide').onclick=()=>hideTools(true);el('unhide').onclick=()=>hideTools(false)
el('minus').onclick=()=>zoomBy(1/1.22);el('plus').onclick=()=>zoomBy(1.22)
el('zoom').onclick=()=>jump(0)
el('next').onclick=()=>openRoom(index+1)
el('previous').onclick=()=>openRoom(index-1)

function switchSide(n){
  if(R().pair)openRoom(R().pair[n],true,chosen)
}
el('pairA').onclick=()=>switchSide(0);el('pairB').onclick=()=>switchSide(1)
el('pairSplit').onclick=()=>{if(R().pair)openRoom(index,true,chosen,!split)}
el('capture').onclick=savePicture
el('retry').onclick=()=>{
  if(failed){wish=failed;change()}
  else openRoom(index)
}
document.addEventListener('keydown',e=>{
  if(!ready||atlas.open||e.metaKey||e.altKey||e.ctrlKey||e.defaultPrevented)return
  if(e.key==='Escape'){if(clean)hideTools(false);else if(split&&!fullscreen())openRoom(index,true,chosen);return}
  const v=width*.038
  if(e.key==='m'||e.key==='M'){if(clean)hideTools(false);openAtlas()}
  else if(e.key==='PageUp')openRoom(index-1)
  else if(e.key==='PageDown')openRoom(index+1)
  else if(e.key==='ArrowLeft')pan(v,0)
  else if(e.key==='ArrowRight')pan(-v,0)
  else if(e.key==='ArrowUp')pan(0,v)
  else if(e.key==='ArrowDown')pan(0,-v)
  else if(e.key==='+'||e.key==='=')zoomBy(1.22)
  else if(e.key==='-')zoomBy(1/1.22)
  else if(e.key==='0'||e.key==='Home')jump(0)
  else if(e.key==='h'||e.key==='H')hideTools(!clean)
  else if((e.key==='f'||e.key==='F')&&!el('full').hidden)full()
  else return
  e.preventDefault()
})
window.addEventListener('blur',()=>{holdingLine=null;pointers.clear();lastMove=-1e3;refresh()})
window.addEventListener('resize',()=>{stop();measure();refresh()})
async function launch(){
  setupRooms();bindView(canvas);bindView(still)
  const route=location.hash.slice(1)
  const [id,detail]=route.split('/')
  const first=lookup.get(id)??0
  const view=Number(detail)||0
  selectScene(first);measure()
  if(el('poster')&&(first||view))el('poster').hidden=true
  el('loading').hidden=false;el('loading').textContent='正在打开'+R().title
  if(el('poster')&&!el('poster').hidden)el('loading').style.visibility='hidden'
  await openRoom(first,false,Number.isInteger(view)?view:0)
  el('loading').style.visibility=''
  if(route==='map')openAtlas()
}
launch().catch(failure)
