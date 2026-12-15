/* Original procedural instrumental score. No downloaded loops or samples. */
'use strict';
const fs=require('node:fs'),[dst,len,shape,key]=process.argv.slice(2);
const dur=Number(len),hz=48000,count=Math.round(dur*hz),tau=2*Math.PI;
if(!dst||!(dur>=2&&dur<=601))throw Error('Expected WAV path, seconds, palette, numeric seed.');
let state=Number(key)>>>0;
const rng=()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296};
const N=Math.max(1,Math.round(dur*({vintage:96,soft:84,linear:100}[shape]||92)/240));
const beat=dur/N/4,kick=shape==='vintage'?.21:shape==='linear'?.165:.105;
const variation=[0,-2,3,2,5,-1][Math.floor(6*rng())];
const groove=rng()*.012+.011;
let left=new Float32Array(count),right=new Float32Array(count),room=new Float32Array(count);
const sin=Math.sin,exp=Math.exp;
const palette={
  D:[38,45,54,57,61,64,69,73,76,74],
  A:[37,45,52,57,59,64,69,71,73,76],
  B:[35,42,54,57,62,66,66,69,71,74],
  F:[30,37,52,57,61,66,66,69,73,76],
  G:[31,38,54,57,59,62,67,71,74,78],
  E:[40,35,55,59,62,66,67,71,74,76],
  S:[33,40,55,59,61,66,69,73,76,78],
  T:[38,45,54,57,62,64,66,69,74,76]
};
const prog=({soft:'DAGTEDSDGBFBEGST',vintage:'DABFGTESGBFAEGST',linear:'BGDAEGSTGAFBEGST'})[shape]||'DABFGTES';
const lick=[[0,1,2,3],[2,1,0,1],[0,2,1,3],[1,0,1,2]][Math.floor(rng()*4)];
function play(time,n,d,g,pan,instrument,wet=.16){
  const f=440*2**((n+variation-69)/12),w=f*tau,off=Math.max(0,Math.floor((time+.018)*hz)),length=Math.min(count-off,Math.ceil((d+.86)*hz));
  const amp=g*(.91+rng()*.16),l=Math.cos((1+pan)*Math.PI/4),r=sin((1+pan)*Math.PI/4);
  const attack=instrument==='keys'?.011:instrument==='bass'?.013:.004;
  let lp=0,hp=0,noise=0;
  for(let i=0;i<length;i++){
    const t=i/hz,p=t*w,z=off+i;
    if(z>=count)break;
    let v=0;
    switch(instrument){
      case 'piano':{
        const u=exp(-t*.77);
        v=u*(.59*sin(p)+.24*sin(p*1.00087)+.17*sin(p*.9993))
         +.49*sin(p*2.0005)*exp(-t*1.38)+.25*sin(p*3.0016)*exp(-t*2.13)
         +.134*sin(p*4.0031)*exp(-t*2.68)+.086*sin(p*5.008)*exp(-t*3.42)
         +.054*sin(p*6.013)*exp(-t*5.25)+.034*sin(p*8.032)*exp(-t*7.42);
        v*=.78+.22*exp(-t*6);
        if(i<4000)v+=.029*(rng()*2-1)*exp(-t*89);
        break;
      }
      case 'keys':
        v=(.83*sin(p+.24*sin(p*2.0007)*exp(-t*2.21))
          +.17*sin(p*2.001)*exp(-t*.92)+.068*sin(p*5.986)*exp(-t*5.1))
          *exp(-t*.565)*(.96+.04*sin(22.7*t));
        break;
      case 'pluck':{
        const q=p+.14*(1-exp(-t*66));
        v=.84*sin(q)*exp(-t*2)+.54*sin(q*2.00005)*exp(-t*3.12)
          +.299*sin(q*3.0004)*exp(-t*3.52)+.092*sin(q*4.001)*exp(-t*4.7)
          -.064*sin(q*6.003)*exp(-t*6.23)-.079*sin(q*7.005)*exp(-t*7.3);
        break;
      }
      case 'bass':{
        const q=p+.2*(1-exp(-t*38));
        v=.86*sin(q)*exp(-t*.84)+.51*sin(2*q+.06)*exp(-t*1.55)
          +.30*sin(3*q+.24)*exp(-t*2.3)+.092*sin(4*q+.04)*exp(-t*3.8);
        break;
      }
      case 'bell':
        v=(.68*sin(p)+.32*sin(1.002*p)) * exp(-t*1.13)
          +.12*sin(2.003*p)*exp(-t*3.5)+.047*sin(4.003*p)*exp(-t*7.9);break;
      case 'kick':
        v=sin(tau*(54*t+.98*(1-exp(-56*t))))*exp(-10.6*t);
        break;
      case 'brush':
      case 'hat':{
        noise=rng()*2-1;lp+=.46*(noise-lp);hp+=.119*(lp-hp);
        v=instrument==='hat'?(noise-lp)*exp(-29*t):
          (1.3*(lp-hp)+.29*sin(1240*t)+.16*sin(4915*t))*exp(-t*18);
        break;
      }
    }
    const env=(1-exp(-t/attack))*(t>d?exp(-(t-d)*(instrument==='keys'||instrument==='piano'||instrument==='bell'?6.8:13)):1);
    const y=v*amp*env*Math.min(1,(length-i)/(hz*.04));
    left[z]+=y*l;right[z]+=y*r;room[z]+=y*wet;
  }
}
for(let i=0;i<N;i++){
  const first=i===0,last=i===N-1,pen=i===N-2;
  const code=last?'T':pen?'S':i===N-3?'E':prog[i%prog.length];
  const b=palette[code],g=last?.85:pen?.84:first?.96:1;
  const at=(t)=>4*i*beat+t*beat+((t%1)===.5?groove:0)+(rng()-.5)*.013;
  play(at(0),b[0],beat*(last?2.34:1.64),.295*g,0,'bass',.034);
  if(!last)play(at(2),b[1],beat*.88,.178*g,0,'bass',.028);
  for(let j=0;j<4;j++)play(at(0)+j*.015,b[j+2],beat*(last?2.3:3.18),.123*g,-.21+.09*j,'keys',.206);
  if(last){
    play(at(.07),74,beat*2.19,.32,.06,'piano',.29);
    play(at(.11),81,beat*1.71,.051,.27,'bell',.58);
    for(let j=0;j<3;j++)play(at(.12+j*.21),b[j+2]+12,beat*1.62,.082,.27,'pluck',.24);
    continue;
  }
  const phrase=pen?[[.04,73,1.3],[1.5,71,.39],[2,69,1.45]]:
    i%4===0?[[.05,b[6+lick[0]],.84],[1,b[6+lick[1]],.44],[1.5,b[6+lick[2]],.93],[2.61,b[6+lick[3]],1.11]]:
    i%4===1?[[.45,b[7],.51],[1,b[6],1.43],[3.43,b[5],.45]]:
    i%4===2?[[0,b[5],.46],[.5,b[6],1.44],[2.51,b[8],.48],[3,b[7],.83]]:
    [[0,b[7],1.27],[1.5,b[6],1.1]];
  for(let j=0;j<phrase.length;j++){
    const [t,n,len]=phrase[j],pan=.04+.008*(n-67);
    play(at(t),n,beat*(len+.16),(len<.5?.237:.292)*g,pan,'piano',.261);
    if(shape==='linear'&&j===0)play(at(t)+.011,n,beat*len,.074,-.04,'bell',.28);
  }
  const arp=i%2?[2,4,5,3]:[3,5,4,5];
  for(let j=0;j<(pen?2:4);j++)play(at(.5+j),b[arp[j]],beat*.71,.115,.29,'pluck',.207);
  if(i%4===3&&!pen){
    play(at(2.51),b[5]+12,beat,.076,-.29,'bell',.41);
    play(at(3.02),b[4]+12,beat,.057,-.17,'bell',.45);
  }
  const flow=(first?.35:pen?.36:1)*(i%8===7?.8:1);
  for(let t of [0,i%4===3?2.5:2])play(at(t),38,.29,kick*flow*(t?.71:1),0,'kick',.02);
  for(let t of [1.025,3.014])play(at(t),38,.19,.107*flow,-.15,'brush',.176);
  if(!first&&!pen)for(let j=0;j<8;j++)play(at(.5*j),38,.114,(j%2?.049:.026)*flow,.29,'hat',.084);
}
// A set of decorrelated early reflections and damped comb tails.
for(const [ch,ms] of [[left,[27,53,113,151,207]],[right,[32,61,91,166,221]]]){
  for(const delay of ms){
    const n=Math.round(delay*hz*.001),line=new Float32Array(n);
    let smooth=0;
    for(let i=0,p=0;i<count;i++){
      const z=line[p];smooth+=.41*(z-smooth);
      ch[i]+=smooth*.259;line[p]=room[i]+smooth*.473;
      if(++p===n)p=0;
    }
  }
}
const out=Buffer.alloc(44+count*4);
out.write('RIFF');out.writeUInt32LE(out.length-8,4);out.write('WAVEfmt ',8);
out.writeUInt32LE(16,16);out.writeUInt16LE(1,20);out.writeUInt16LE(2,22);
out.writeUInt32LE(hz,24);out.writeUInt32LE(hz*4,28);out.writeUInt16LE(4,32);out.writeUInt16LE(16,34);
out.write('data',36);out.writeUInt32LE(count*4,40);
for(let i=0;i<count;i++){
  const fade=Math.max(0,Math.min(1,i/(hz*.039),(count-1-i)/(hz*Math.min(1.12,dur*.237))));
  const mul=fade*fade*(3-2*fade)*30600;
  out.writeInt16LE(Math.round(mul*Math.tanh(1.57*left[i])),44+4*i);
  out.writeInt16LE(Math.round(mul*Math.tanh(1.57*right[i])),46+4*i);
}
fs.writeFileSync(dst,out,{flag:'wx'});
