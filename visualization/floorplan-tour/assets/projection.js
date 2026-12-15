'use strict'
const halfPi=Math.PI*.5,PI=Math.PI,TAU=PI*2,DEG=PI/180
const limit=(x,a,b)=>Math.max(a,Math.min(b,x))
const wrapAngle=x=>x-TAU*Math.floor(x/TAU+.5)
function pixels(img,create=()=>document.createElement('canvas')){
  const iw=img.naturalWidth||img.width,ih=img.naturalHeight||img.height
  const low=(typeof navigator!=='undefined'&&navigator.deviceMemory&&navigator.deviceMemory<=4)
  const mul=iw>4096&&(low||Math.min(window.innerWidth,window.innerHeight)<520)?.5:1
  const w=Math.round(iw*mul),h=Math.round(ih*mul)
  // Read the sphere in horizontal blocks so a fallback canvas never has to be 32 MP.
  const c=create();c.width=w;c.height=Math.min(h,384)
  const ctx=c.getContext('2d',{willReadFrequently:true,alpha:false})
  const src=new Uint32Array(w*h)
  for(let y=0;y<h;y+=c.height){
    const rows=Math.min(c.height,h-y)
    ctx.drawImage(img,0,y/mul,iw,rows/mul,0,0,w,rows)
    src.set(new Uint32Array(ctx.getImageData(0,0,w,rows).data.buffer),y*w)
  }
  c.width=1;c.height=1
  return {w,h,src}
}
function filtered(tex,u,v,wrap){
  const {src,w,h}=tex
  if(wrap){if(u>=w)u-=w;if(u<0)u+=w}
  u=Math.max(0,Math.min(w-.00001,u));v=Math.max(0,Math.min(h-1,v))
  const x=u|0,y=v|0,x2=x+1<w?x+1:wrap?0:x,y2=y+1<h?y+1:y
  const r=(u-x)*256|0,s=(v-y)*256|0
  const a=src[y*w+x],b=src[y*w+x2],c=src[y2*w+x],d=src[y2*w+x2]
  const k=0x00ff00ff,l=0x0000ff00
  const m=(((a&k)*(256-r)+(b&k)*r)>>>8)&k,n=(((c&k)*(256-r)+(d&k)*r)>>>8)&k
  const t=(((a&l)*(256-r)+(b&l)*r)>>>8)&l,z=(((c&l)*(256-r)+(d&l)*r)>>>8)&l
  return (0xff000000|((((m*(256-s)+n*s)>>>8)&k))|((((t*(256-s)+z*s)>>>8)&l)))
}
// In the software renderer interpolate a finely spaced grid of rays within a scanline.
// The spherical wrap and the comparison cut are evaluated per pixel. Both views share the same lens.
function renderPixels(old,hd,out,W,H,cam){
  const {yaw,pitch,fov,divider}=cam
  const axis=pitch*(cam.lean===undefined?1:cam.lean),shift=Math.tan(pitch-axis)
  const k=2*Math.tan(fov/2)/W,co=Math.cos(axis),sn=Math.sin(axis),bend=cam.panini ? .25 : 0
  let cursor=0
  for(let j=0;j<H;j++){
    const y=(H*.5-j-.5)*k+shift,center=co-y*sn
    const step=Math.abs(center)<.09?1:Math.abs(center)<.3?4:12
    let x=(.5-W*.5)*k,depth=1-bend*x*x,forward=co*depth-y*sn,up=co*y+sn*depth
    let p=Math.atan2(x,forward)+yaw,t=Math.atan2(up,Math.sqrt(x*x+forward*forward))
    for(let i=0;i<W;){
      const end=Math.min(W,i+step)
      x=(end+.5-W*.5)*k
      depth=1-bend*x*x;forward=co*depth-y*sn;up=co*y+sn*depth
      const q=Math.atan2(x,forward)+yaw,r=Math.atan2(up,Math.sqrt(x*x+forward*forward))
      const dp=wrapAngle(q-p)/(end-i),dt=(r-t)/(end-i)
      for(;i<end;i++,p+=dp,t+=dt){
        let a=wrapAngle(p)/TAU,v=-t/PI
        if(i+.5>=divider*W){
          out[cursor++]=filtered(hd,(a+.5)*hd.w-.5,(v+.5)*hd.h-.5,true)
        }else{
          out[cursor++]=filtered(old,(a+.5)*old.w-.5,(v+.5)*old.h-.5,true)
        }
      }
      p=q;t=r
    }
  }
}

const VERTEX_SOURCE = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner*2.0-1.0,0.0,1.0);
}`
const FRAGMENT_SOURCE = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D leftTex;
uniform sampler2D rightTex;
uniform vec2 viewport;
uniform vec4 lens; // yaw, optical pitch, tangent scale, vertical shift
uniform float divider;
uniform float bend;

out vec4 color;
void main(){
  vec2 pt=(gl_FragCoord.xy-viewport*.5)*lens.z;
  pt.y+=lens.w;
  float c=cos(lens.y),s=sin(lens.y);
  // Inverse Panini (d=1) for wide shots. A zero coefficient retains rectilinear projection.
  float depth=1.-bend*pt.x*pt.x;
  float z=c*depth-pt.y*s;
  float lat=atan(pt.y*c+s*depth,length(vec2(pt.x,z)));
  float turn=fract(0.5+(atan(pt.x,z)+lens.x)*0.15915494309189535);
  float v=.5-lat*.3183098861837907;
  vec2 uv=vec2(turn,v);
  // A longitude crosses 1 -> 0 at the same ray. Use the shorter UV delta at that line.
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  dx.x-=floor(dx.x+.5);
  dy.x-=floor(dy.x+.5);
  if(gl_FragCoord.x>=divider*viewport.x){
    color=textureGrad(rightTex,uv,dx*.89,dy*.89);
  }else{
    color=textureGrad(leftTex,uv,dx*.89,dy*.89);
  }
}`
function onGPU(canvas){
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,preserveDrawingBuffer:false,powerPreference:'low-power'})
  if(!gl||typeof gl.createShader!=='function')throw new Error('WebGL2 unavailable')
  if(gl.getParameter(gl.MAX_TEXTURE_SIZE)<4096)throw new Error('Small texture limit')
  function compile(type,src){
    const sh=gl.createShader(type)
    gl.shaderSource(sh,src);gl.compileShader(sh)
    if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(sh))
    return sh
  }
  const vs=compile(gl.VERTEX_SHADER,VERTEX_SOURCE),fs=compile(gl.FRAGMENT_SHADER,FRAGMENT_SOURCE)
  const program=gl.createProgram()
  gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program))
  gl.deleteShader(vs);gl.deleteShader(fs)
  gl.useProgram(program);gl.bindVertexArray(gl.createVertexArray());gl.disable(gl.DEPTH_TEST)
  const loc=name=>gl.getUniformLocation(program,name)
  const uLens=loc('lens'),uViewport=loc('viewport'),uDivider=loc('divider'),uBend=loc('bend')
  const ext=gl.getExtension('EXT_texture_filter_anisotropic')
  const textures=[gl.createTexture(),gl.createTexture()]
  const bound=[null,null]
  const cap=gl.getParameter(gl.MAX_TEXTURE_SIZE)
  const size=gl.getParameter(gl.MAX_VIEWPORT_DIMS)
  function upload(i,img,name,detailed){
    gl.uniform1i(loc(name),i)
    if(bound[i]===img)return
    const iw=img.naturalWidth||img.width
    let tmp
    if(iw>cap){
      tmp=document.createElement('canvas')
      tmp.width=4096;tmp.height=2048
      tmp.getContext('2d',{alpha:false}).drawImage(img,0,0,4096,2048)
    }
    gl.activeTexture(gl.TEXTURE0+i)
    gl.bindTexture(gl.TEXTURE_2D,textures[i])
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,detailed?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,tmp||img)
    if(tmp){tmp.width=1;tmp.height=1}
    if(detailed){
      gl.generateMipmap(gl.TEXTURE_2D)
      if(ext)gl.texParameterf(gl.TEXTURE_2D,ext.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(4,gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)))
    }
    bound[i]=img
  }
  let checked=false
  return {hardware:true,maxSide:Math.min(size[0],size[1],gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)),
  release(){
    for(let i=0;i<2;i++){
      if(bound[i]){gl.deleteTexture(textures[i]);textures[i]=gl.createTexture();bound[i]=null}
    }
  },
  set(original,hd){
    if(original)upload(0,original,'leftTex',true)
    else{
      gl.uniform1i(loc('leftTex'),1)
      if(bound[0]){
        gl.deleteTexture(textures[0]);textures[0]=gl.createTexture()
        bound[0]=null
      }
    }
    upload(1,hd,'rightTex',true)
    if(gl.getError()!==gl.NO_ERROR||gl.isContextLost())throw new Error('Texture upload unavailable')
    checked=false
  },
  draw(cam){
    const w=canvas.width,h=canvas.height,angle=cam.pitch*cam.lean
    gl.viewport(0,0,w,h);gl.uniform2f(uViewport,w,h)
    gl.uniform4f(uLens,cam.yaw,angle,2*Math.tan(cam.fov/2)/w,Math.tan(cam.pitch-angle))
    gl.uniform1f(uDivider,cam.divider)
    gl.uniform1f(uBend,cam.panini ? .25 : 0)
    gl.drawArrays(gl.TRIANGLES,0,3)
    if(!checked){checked=true;if(gl.getError()!==gl.NO_ERROR)throw new Error('Draw failed')}
  }}
}
function onCPU(canvas){
  const context=canvas.getContext('2d',{alpha:false})
  if(!context)throw new Error('Missing canvas')
  let a,b,target,screen
  return {hardware:false,maxSide:4096,release(){a=null;b=null;target=null;screen=null},set(original,hd){
    a=null;b=null
    a=original?pixels(original):null;b=pixels(hd)
  },draw(cam){
    const w=canvas.width,h=canvas.height
    if(!target||target.width!==w||target.height!==h){
      target=context.createImageData(w,h)
      screen=new Uint32Array(target.data.buffer)
    }
    renderPixels(a,b,screen,w,h,cam)
    context.putImageData(target,0,0)
  }}
}
