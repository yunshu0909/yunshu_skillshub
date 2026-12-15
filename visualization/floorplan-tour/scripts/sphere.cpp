// Local lens tools for an existing equirectangular sphere. These routines never synthesize rooms.
#include "stitch.hpp"
#include <stdexcept>
#include <thread>

void fresh(const string& path){
 if(fs::exists(path)||fs::is_symlink(path))throw runtime_error("Choose a new output path: "+path);
 if(fs::path(path).has_parent_path())fs::create_directories(fs::path(path).parent_path());
}
double number(const char *text,double lo,double hi){
 size_t n=0;double v=stod(text,&n);
 if(n!=string(text).size()||!isfinite(v)||v<lo||v>hi)throw runtime_error("Invalid argument");
 return v;
}
Image load(const string& f){
 ifstream input(f,ios::binary);
 if(!input)throw runtime_error("Cannot read "+f);
 const bool jpeg=input.peek()==255;input.close();
 Image src=jpeg?jpegLoad(f):Image(f);
 if(src.w!=2*src.h||src.w<1024)throw runtime_error("Expected a real equirectangular sphere, width = twice height");
 return src;
}
inline Col globe(const Image &I,double yaw,double pitch){
 double x=(yaw/360.+.5)*I.w-.5;
 x-=floor(x/I.w)*I.w;
 double y=(.5-pitch/180.)*I.h-.5;
 if(x<I.w-1)return I.sample(x,y);
 return mix(I.sample(I.w-1,y),I.sample(0,y),x-(I.w-1));
}
double lensScale(double fov,bool wide){
 return wide?2*tan(fov*.25*rad):tan(fov*.5*rad);
}
void view(const Image &tex,Image &to,int sx,int sy,int w,int h,double yaw,double pitch,double fov,int samples=1,bool wide=false){
 const double f=2*lensScale(fov,wide)/w;
 double n=clamp((abs(pitch)-12)/30.,0.,1.);
 const double lean=max(.18+.82*n*n*(3.-2.*n),.85*clamp((1.22-double(w)/h)/.72,0.,1.));
 const double optical=pitch*rad*lean,s=sin(optical),c=cos(optical);
 const double shift=tan(rad*pitch-optical);
 for(int j=0;j<h;j++)for(int i=0;i<w;i++){
    Col total;
    for(int u=0;u<samples;u++)for(int v=0;v<samples;v++){
      double x=(i+(u+.5)/samples-w*.5)*f,y=(h*.5-j-(v+.5)/samples)*f+shift;
      double depth=wide?1-.25*x*x:1,z=c*depth-y*s;
      double a=yaw+atan2(x,z)/rad,b=atan2(y*c+s*depth,sqrt(x*x+z*z))/rad;
      total=total+globe(tex,a,b);
    }
    to(sx+i,sy+j)=total*(1.f/(samples*samples));
 }
}

void split(const string& file,const string& dir){
 fresh(dir);auto src=load(file);
 fs::create_directories(dir+"/source");
 fs::create_directories(dir+"/detail");
 for(int k=0;k<10;k++){
  const bool side=k<8,up=k==8;
  const int w=side?528:760,h=side?864:760;
  Image part(w,h);
  for(int j=0;j<h;j++)for(int i=0;i<w;i++){
    const double u=(i+.5)/w-.5,v=(j+.5)/h-.5;
    if(side)part(i,j)=globe(src,45*k+55*u+180./src.w,35-90*(v+.5)-90./src.h);
    else{
      const double lens=2*tan((up?63.:44.)*rad);
      part(i,j)=globe(src,atan2(u,up?v:-v)/rad+180./src.w,(up?1:-1)*atan2(1.,lens*hypot(u,v))/rad-90./src.h);
    }
  }
  part.png(dir+"/source/"+to_string(k)+".png");
 }
}
void join(const string& dir,const string& dest,const string& boardFile){
 if(dest==boardFile)throw runtime_error("Use separate paths for the sphere and the proof");
 fresh(dest);fresh(boardFile);
 for(int k=0;k<10;k++)for(string leaf:{"source","detail"}){
    auto path=dir+"/"+leaf+"/"+to_string(k)+".png";
    if(!fs::is_regular_file(path))throw runtime_error("Missing tile: "+path);
 }
 Image a(W,H);
 horizontal(a,dir);
 cap(a,dir,true);cap(a,dir,false);
  double err=0,maxerr=0;
  for(int y=0;y<H;y++){
    double gap=(a(0,y)-a(W-1,y)).mag();err+=gap;maxerr=max(maxerr,gap);
  }
  cout<<"360 closure mean absolute diff "<<err/H<<" peak "<<maxerr<<endl;
  a.jpg(dest,94);
  Image board(1800,3*322);
  for(int i=0;i<4;i++){
    view(a,board,450*i,0,450,322,i*90,-10,95,3);
    view(a,board,450*i,322,450,322,i*90+45,-12,95,3);
  }
  view(a,board,0,644,450,322,0,87,110,3);
  view(a,board,450,644,450,322,0,-86,94,3);
  view(a,board,900,644,450,322,-25,-38,71,3);
  view(a,board,1350,644,450,322,25,-38,71,3);
  board.jpg(boardFile,91);

}
void frame(const Image& src,const string& out,double yaw,double pitch,double fov,int w,int h,bool wide){
 fresh(out);Image result(w,h);
 view(src,result,0,0,w,h,yaw,pitch,fov,w<=700?3:2,wide);
 result.jpg(out,w<=700?86:94);
}
// Read actual rays per frame. The smooth movement is a change in viewing direction at one station.
void film(const Image& src,int w,int h,int frames,double yaw,double pitch,double fov,double delta,bool wide){
 Image frame(w,h);
 const int workers=clamp(int(thread::hardware_concurrency()),1,8);
 for(int k=0;k<frames;k++){
  const double linear=double(k)/(frames-1),q=linear*linear*(3.-2.*linear);
  const double a=yaw+(q-.5)*delta,p=pitch+.6*(q-.5);
  const double z0=lensScale(fov,wide)*(1.02-.04*q),scl=2*z0/w;
  const double n=clamp((abs(p)-12.)/30.,0.,1.);
  const double lean=max(.18+.82*n*n*(3.-2.*n),.85*clamp((1.22-double(w)/h)/.72,0.,1.));
  const double op=p*rad*lean,s=sin(op),c=cos(op),shift=tan(p*rad-op);
  auto rows=[&](int low,int high){
    for(int j=low;j<high;j++){
      const double y=(h*.5-j-.5)*scl+shift;
      double x=(.5-.5*w)*scl,depth=wide?1-.25*x*x:1,f=c*depth-y*s,up=c*y+s*depth;
      const int step=abs(f)<.12?1:abs(f)<.3?3:8;
      double u=a+atan2(x,f)/rad,v=atan2(up,sqrt(x*x+f*f))/rad;
      for(int i=0;i<w;){
        const int end=min(i+step,w);
        x=(end+.5-w*.5)*scl;
        depth=wide?1-.25*x*x:1;f=c*depth-y*s;up=c*y+s*depth;
        const double u1=a+atan2(x,f)/rad,v1=atan2(up,sqrt(x*x+f*f))/rad;
        const double du=wrap(u1-u)/(end-i),dv=(v1-v)/(end-i);
        for(;i<end;i++,u+=du,v+=dv)frame(i,j)=globe(src,u,v);
        u=u1;v=v1;
      }
    }
  };
  vector<thread> jobs;for(int r=1;r<workers;r++)jobs.emplace_back(rows,r*h/workers,(r+1)*h/workers);
  rows(0,h/workers);for(auto &job:jobs)job.join();
  auto rgb=frame.rgb();cout.write((const char*)rgb.data(),rgb.size());
  if(!cout)throw runtime_error("Could not write video frame");
 }
}
int main(int n,char**v){
 try{
  const string cmd=n>=2?v[1]:"";
  if(cmd=="split"&&n==4)split(v[2],v[3]);
  else if(cmd=="join"&&n==5)join(v[2],v[3],v[4]);
  else if((cmd=="frame"||cmd=="wide-frame")&&n==9)frame(load(v[2]),v[3],number(v[4],-3600,3600),number(v[5],-89,89),
          number(v[6],8,cmd=="wide-frame"?146:118),number(v[7],96,4096),number(v[8],64,4096),cmd=="wide-frame");
  else if((cmd=="film"||cmd=="wide-film")&&n==10)film(load(v[2]),number(v[3],160,1920),number(v[4],90,1080),
          number(v[5],2,18000),number(v[6],-3600,3600),number(v[7],-86,86),number(v[8],8,cmd=="wide-film"?146:118),number(v[9],-40,40),cmd=="wide-film");
  else throw runtime_error("Usage: sphere split base.png newDir | join dir sphere.jpg proof.jpg | [wide-]frame sphere.jpg output.jpg yaw pitch hfov w h | [wide-]film sphere.jpg w h frames yaw pitch hfov pan");
  return 0;
 }catch(const exception& e){cerr<<e.what()<<endl;return 1;}
}
