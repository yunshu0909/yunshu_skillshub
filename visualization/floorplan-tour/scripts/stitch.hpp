#pragma once
#include "image.hpp"
#include <memory>
#include <iomanip>
#include <fstream>
#include <sstream>
#include <filesystem>
namespace fs=std::filesystem;

inline double wrap(double a){return a-360*floor((a+180)/360.);}
Image jpegLoad(const string &file){
 ifstream in(file,ios::binary);if(!in.good())throw runtime_error(file);
 stringstream ss;ss<<in.rdbuf();auto bytes=ss.str();
 auto dec=tj3Init(TJINIT_DECOMPRESS);
 if(!dec)throw runtime_error("JPEG decoder unavailable");
 auto *p=(unsigned char*)bytes.data();
 if(tj3DecompressHeader(dec,p,bytes.size()))throw runtime_error("jpeg header "+file);
 int w=tj3Get(dec,TJPARAM_JPEGWIDTH),h=tj3Get(dec,TJPARAM_JPEGHEIGHT);
 if(w<=0||h<=0||double(w)*h>1.e8)throw runtime_error("Invalid JPEG dimensions");
 vector<unsigned char> tmp(w*h*3);
 if(tj3Decompress8(dec,p,bytes.size(),tmp.data(),w*3,TJPF_RGB))throw runtime_error("jpeg body "+file);
 tj3Destroy(dec);Image out(w,h);
 for(int i=0;i<w*h;i++)out.p[i]={float(tmp[i*3]),float(tmp[i*3+1]),float(tmp[i*3+2])};
 return out;
}
struct View {
 Image src,tex;Fit field;int num;
 View(const string &room,int id):
 src(room+"/source/"+to_string(id)+".png"),
 tex(room+"/detail/"+to_string(id)+".png"),
 field(src,tex),num(id){
  // Portrait restores may keep the composition but change the numeric aspect by a few percent.
  // Register them in normalized camera space. Flag larger changes for a new render.
  if(tex.w<=src.w||tex.h<=src.h)throw runtime_error("Please supply a detailed render for tile "+to_string(id));
  double gap=abs(double(tex.w)/tex.h-double(src.w)/src.h);
  if(gap>.01)cerr<<"Check crop "<<room<<" "<<id<<" "<<tex.w<<"x"<<tex.h<<endl;
  if(gap>.047)throw runtime_error("Unexpected ratio "+room+" "+to_string(id));
 }
 Col bilens(double x,double y)const{
   double u=x*src.w,v=y*src.h;
   double tx=field.dx.sample(u/Fit::step,v/Fit::step)/src.w;
   double ty=field.dy.sample(u/Fit::step,v/Fit::step)/src.h;
   return tex.cubic((x+tx)*tex.w-.5,(y+ty)*tex.h-.5);
 }
 Col polar(double lon,double lat)const{
   const bool sky=num==8;
   double s=.5/tan((sky?63.:44.)*rad)/tan(abs(lat)*rad);
   double u=.5+s*sin(lon*rad),v=.5+(sky?1:-1)*s*cos(lon*rad);
   return bilens(u,v);
 }
};
// Image alignment is solved only inside the common area of two perspective fields.
// A low-cost path avoids edges. Smooth the low spatial frequencies over a wider band.
static Image smaller(const Image &I,int k){
  Image a((I.w+k-1)/k,(I.h+k-1)/k);
  for(int j=0;j<a.h;j++)for(int i=0;i<a.w;i++){
    Col sum;int m=0;
    for(int y=j*k;y<min((j+1)*k,I.h);y++)for(int x=i*k;x<min((i+1)*k,I.w);x++){
       sum=sum+I(x,y);m++;
    }
    a(i,j)=sum*(1.f/m);
  }
  return a;
}
Image seam(const Image &A,const Image &B,bool loop=false){
 const int m=A.w,n=A.h;
 vector<int8_t> back(n*m);
 vector<float> dp(m,0),next(m);
 vector<int> cut(n);
 Image delta(m,n);
 for(int i=0;i<m*n;i++)delta.p[i]=B.p[i]-A.p[i];
 auto mid=smaller(delta,12),low=smaller(delta,45);
 for(int j=0;j<n;j++){
    int j1=max(0,j-2),j2=min(n-1,j+2);
    float radius=m*.34;
    if(loop)radius=min(radius,float(1+min(j,n-1-j)));
    fill(next.begin(),next.end(),1e10);
    for(int i=m/2-int(radius);i<=m/2+int(radius);i++){
       float d=i-m/2.,e=dp[i];int backtrack=0;
       for(int k=-2;k<=2;k++){
         float ed=dp[i+k]+1.15f*k*k;
         if(ed<e){backtrack=k;e=ed;}
       }
       back[j*m+i]=backtrack;
       auto grad=[&](const Image &a){return (a(i+1,j)-a(i-1,j)).mag()+(a(i,j2)-a(i,j1)).mag();};
       float err=delta(i,j).mag()*.48f+.13f*(delta(i-2,j).mag()+delta(i+2,j).mag()+delta(i,j1).mag()+delta(i,j2).mag());
       next[i]=e+err+min(32.f,.098f*(grad(A)+grad(B)))+8.f*d*d/(m*m*.11);
    }
    swap(dp,next);
 }
 int pos=min_element(dp.begin(),dp.end())-dp.begin();
 for(int j=n-1;j>=0;j--){cut[j]=pos;pos+=back[m*j+pos];}
 Image result(m,n);
 for(int j=0;j<n;j++)for(int i=0;i<m;i++){
   float gap=i-cut[j],L=min(float(cut[j]),float(m-1-cut[j]));
   auto fade=[&](float r){return float(smooth(.5+.5*gap/min(r,L)));};
   float a=fade(5),b=fade(26),c=fade(86);
   if(abs(gap)>L){result(i,j)=gap<0?A(i,j):B(i,j);continue;}
   Col x=mid.sample((i+.5)/12-.5,(j+.5)/12-.5),y=low.sample((i+.5)/45-.5,(j+.5)/45-.5);
   result(i,j)=mix(A(i,j),B(i,j),a)+x*(b-a)+y*(c-b);
 }
 return result;
}
const int YH=1252,YL=3298;
inline int colAt(int n,int x){return (W/2+n*(W/8)+x+W)%W;}
void horizontal(Image &a,const string &room){
 constexpr int border=108,half=512,tile=2*(half+border),rows=YL-YH;
 vector<Image> strips;
 for(int n=0;n<8;n++){
   View src(room,n);
   Image local(tile,rows);
   for(int j=0;j<rows;j++)for(int i=0;i<tile;i++){
     int s=i-half-border,x=colAt(n,s),r=j+YH;
     double y=elevAt(r);
     local(i,j)=src.bilens(.5+(s+.5)*unit/55,(35-y)/90);
     if(i>=2*border&&i<tile-2*border)a(x,r)=local(i,j);
   }
   strips.push_back(std::move(local));
 }
 for(int n=0;n<8;n++){
   Image x(2*border,rows),y(2*border,rows);
   for(int j=0;j<rows;j++)for(int i=0;i<2*border;i++){
     x(i,j)=strips[n](tile-2*border+i,j);
     y(i,j)=strips[(n+1)%8](i,j);
   }
   auto merged=seam(x,y);
   for(int j=0;j<rows;j++)for(int i=0;i<2*border;i++)a(colAt(n,half-border+i),YH+j)=merged(i,j);
 }
}
void cap(Image &out,const string &room,bool sky){
  View lens(room,sky?8:9);
  const int border=sky?158:182;
  Image A(border,W),B(border,W);
  const int top=sky?0:YL-border,end=sky?YH+border:H;
  for(int y=top;y<end;y++){
    double lat=elevAt(y);
    for(int x=0;x<W;x++){
      Col c=lens.polar(yawAt(x),lat);
      if(y<YH||y>=YL){out(x,y)=c;continue;}
      int r=sky?y-YH:y+border-YL;
      A(r,x)=sky?c:out(x,y);B(r,x)=sky?out(x,y):c;
    }
  }
  auto joint=seam(A,B,true);
  for(int j=0;j<border;j++)for(int x=0;x<W;x++)out(x,sky?YH+j:YL-border+j)=joint(j,x);
}
