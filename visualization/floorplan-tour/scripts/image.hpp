#pragma once
#include <cmath>
#include <utility>
#include <string>
#include <algorithm>
#include <vector>
#include <cstdio>
#include <cstdlib>
#include <numeric>
#include <array>
#include <fstream>
#include <iostream>
#include <png.h>
#include <turbojpeg.h>
using namespace std;
constexpr double rad=3.14159265358979323846/180.;
constexpr int W=8192,H=4096,Y0=2048;
constexpr double unit=360./W;
inline double yawAt(int x){return (x+.5-W*.5)*unit;}
inline double elevAt(int y){return (Y0-y-.5)*unit;}
inline double smooth(double t){t=clamp(t,0.,1.);return t*t*(3.-2.*t);}
struct Col {
 float r=0,g=0,b=0;
 Col operator+(Col a) const{return {r+a.r,g+a.g,b+a.b};}
 Col operator-(Col a) const{return {r-a.r,g-a.g,b-a.b};}
 Col operator*(float f)const{return {r*f,g*f,b*f};}
 float l() const{return .24f*r+.65f*g+.11f*b;}
 float mag()const{return .30f*abs(r)+.52f*abs(g)+.18f*abs(b);}
};
inline unsigned char clip(float x){return (unsigned char)clamp(x+.5f,0.f,255.f);}
inline Col mix(Col a,Col b,float v){return a+(b-a)*v;}
template<class T>struct Grid{
 int w,h;vector<T> p;
 explicit Grid(int w=0,int h=0):w(w),h(h),p(size_t(w)*h){}
 T& operator()(int x,int y){return p[y*w+x];}
 const T& operator()(int x,int y)const{return p[y*w+x];}
 const T& at(int x,int y)const{return (*this)(clamp(x,0,w-1),clamp(y,0,h-1));}
 T sample(double x,double y)const{
   int a=floor(x),b=floor(y);float u=x-a,v=y-b;
   return (at(a,b)*(1-u)+at(a+1,b)*u)*(1-v)+(at(a,b+1)*(1-u)+at(a+1,b+1)*u)*v;
 }
};
struct Image:Grid<Col>{
 using Grid<Col>::Grid;
 explicit Image(string f){
   png_image h0{};h0.version=PNG_IMAGE_VERSION;
   if(!png_image_begin_read_from_file(&h0,f.c_str()))throw runtime_error(f);
   if(!h0.width||!h0.height||double(h0.width)*h0.height>1.e8)throw runtime_error("Invalid PNG dimensions");
   h0.format=PNG_FORMAT_RGB;w=h0.width;h=h0.height;
   vector<unsigned char> data(PNG_IMAGE_SIZE(h0));
   if(!png_image_finish_read(&h0,nullptr,data.data(),0,nullptr))throw runtime_error("bad PNG");
   png_image_free(&h0);p.resize(w*h);
   for(int i=0;i<w*h;i++)p[i]={(float)data[3*i],(float)data[3*i+1],(float)data[3*i+2]};
 }
 vector<unsigned char> rgb()const{
   vector<unsigned char> data(w*h*3);
   for(int i=0;i<w*h;i++){data[3*i]=clip(p[i].r);data[3*i+1]=clip(p[i].g);data[3*i+2]=clip(p[i].b);}
   return data;
 }
 void png(string f) const{
   png_image h0{};h0.version=PNG_IMAGE_VERSION;h0.width=w;h0.height=h;h0.format=PNG_FORMAT_RGB;
   if(!png_image_write_to_file(&h0,f.c_str(),0,rgb().data(),0,nullptr))throw runtime_error(f);
 }
 void jpg(string f,int quality=96)const{
   auto t=tj3Init(TJINIT_COMPRESS);if(!t)throw runtime_error("jpeg");
   tj3Set(t,TJPARAM_QUALITY,quality);tj3Set(t,TJPARAM_SUBSAMP,TJSAMP_444);tj3Set(t,TJPARAM_OPTIMIZE,1);
   unsigned char *data=nullptr;size_t len=0;auto pixels=rgb();
   if(tj3Compress8(t,pixels.data(),w,w*3,h,TJPF_RGB,&data,&len))throw runtime_error(tj3GetErrorStr(t));
   ofstream output(f,ios::binary);
   output.write((char*)data,len);output.close();
   if(!output)throw runtime_error("Could not write "+f);
   tj3Free(data);tj3Destroy(t);
 }
 Col cubic(double x,double y)const{
   int a=floor(x),b=floor(y);
   auto cubic1=[](Col n,Col m,Col k,Col p,float f){
     return m+((k-n)+(n*2.-m*5.+k*4.-p+((m-k)*3.+p-n)*f)*f)*(.5f*f);
   };
   Col rows[4];
   for(int i=-1;i<3;i++)rows[i+1]=cubic1(at(a-1,b+i),at(a,b+i),at(a+1,b+i),at(a+2,b+i),x-a);
   return cubic1(rows[0],rows[1],rows[2],rows[3],y-b);
 }
};
// Perspective calibration grid. Fit small local offsets against the exact view that was re-rendered.
// Compare normalized luma in neighborhoods and reject confidence-poor motion on flat surfaces.
struct Fit {
 static constexpr int step=32;
 Grid<float> dx,dy;
 Fit(const Image &a,const Image &b){
   if(a.w<80||a.h<80||b.w<80||b.h<80)throw runtime_error("Tile too small");
   int w=a.w,h=a.h,nx=(w+step-1)/step+1,ny=(h+step-1)/step+1;
   Grid<float> L(w,h),R(w,h);
   for(int y=0;y<h;y++)for(int x=0;x<w;x++){
     L(x,y)=a(x,y).l();
     R(x,y)=b.sample((x+.5)*b.w/w-.5,(y+.5)*b.h/h-.5).l();
   }
   dx=Grid<float>(nx,ny);dy=Grid<float>(nx,ny);Grid<float> quality(nx,ny);
   for(int j=0;j<ny;j++)for(int i=0;i<nx;i++){
     int xc=clamp(i*step,32,w-33),yc=clamp(j*step,32,h-33);
     float s=0,s2=0;int n=0;
     for(int y=yc-24;y<=yc+24;y+=4)for(int x=xc-24;x<=xc+24;x+=4){
       float l=L(x,y);s+=l;s2+=l*l;n++;
     }
     float v1=max(0.f,(s2-s*s/n)/n);
     if(v1<9)continue;
     auto err=[&](int u,int v){
       float t=0,t2=0,ts=0;
       for(int y=yc-24;y<=yc+24;y+=4)for(int x=xc-24;x<=xc+24;x+=4){
         float l=R(x+u,y+v);t+=l;t2+=l*l;ts+=l*L(x,y);
       }
       float v2=max(0.f,(t2-t*t/n)/n);
       return 1-(ts-t*s/n)/(n*sqrt((v1+2.f)*(v2+2.f)))+.00065f*(u*u+v*v);
     };
     float best=2;int bu=0,bv=0;
     for(int v=-6;v<=6;v+=2)for(int u=-6;u<=6;u+=2){
       float e=err(u,v);if(e<best){best=e;bu=u;bv=v;}
     }
     int qx=bu,qy=bv;
     for(int v=qy-1;v<=qy+1;v++)for(int u=qx-1;u<=qx+1;u++){
       float e=err(u,v);if(e<best){best=e;bu=u;bv=v;}
     }
     auto sub=[&](float l,float r){return clamp(.5f*(l-r)/max(l+r-2*best,.00001f),-.5f,.5f);};
     dx(i,j)=bu+sub(err(bu-1,bv),err(bu+1,bv));dy(i,j)=bv+sub(err(bu,bv-1),err(bu,bv+1));
     quality(i,j)=smooth((.48-best)/.32)*smooth(v1/135.);
   }
   auto smoothFit=[&](Grid<float> &d){
     Grid<float> out(nx,ny);
     for(int j=0;j<ny;j++)for(int i=0;i<nx;i++){
       float s=0,t=.17;
       for(int v=-2;v<=2;v++)for(int u=-2;u<=2;u++){
         float q=quality.at(i+u,j+v)*exp(-.74f*(u*u+v*v));
         s+=q*d.at(i+u,j+v);t+=q;
       }
       out(i,j)=s/t;
     }
     d=std::move(out);
   };
   smoothFit(dx);smoothFit(dy);
 }
};
