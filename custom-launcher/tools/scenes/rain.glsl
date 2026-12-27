// rain on a window at night, city lights far behind it; full colour
float disc(vec2 d,float r){ float l=length(d); return smoothstep(r+.006,r-.006,l)*(.55+.60*smoothstep(r*.45,r,l)); }
vec3 city(vec2 p){                                          // p in units of the height
  vec3 c=mix(vec3(.050,.080,.125),vec3(.016,.028,.055),smoothstep(.2,1.,p.y));
  for(int L=0;L<3;L++){ float fl=float(L); float ce=mix(.19,.46,fl/2.); vec2 g=p/ce+fl*5.3, id=floor(g);
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 j=id+vec2(x,y); vec2 rr=h22(j+fl*17.); float k=h21(j*2.3+fl*5.); if(k<.46) continue;
      vec2 pc=(j+.15+.7*rr-fl*5.3)*ce; float band=exp(-pow((pc.y-.52)*2.7,2.)); float I=disc(p-pc,ce*(.17+.20*rr.y))*band*(.22+.78*rr.x)*mix(.70,.30,fl/2.);
      float t=h21(j*4.1+fl*2.); vec3 h=t<.40?vec3(1.,.52,.18):t<.62?vec3(1.,.78,.50):t<.75?vec3(1.,.15,.14):t<.91?vec3(.22,.60,1.):vec3(.30,.92,.76); c+=h*I*1.2; } }
  c+=vec3(.95,.52,.24)*.10*exp(-pow((p.y-.42)*3.4,2.));
  return c; }
// drops on the glass: the normal offset (xy) and the mask (z)
vec3 drops(vec2 p){
  vec3 a=vec3(0.);
  for(int L=0;L<4;L++){ float fl=float(L); float sc=mix(34.,8.5,pow(fl/3.,.7)); vec2 g=p*sc+fl*7.7, id=floor(g);
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 j=id+vec2(x,y); vec2 rr=h22(j+fl*31.); float k=h21(j*3.3+fl*11.); if(k<mix(.58,.74,fl/3.)) continue;
      vec2 d=g-j-.2-.6*rr; d.y*=.84; d.x+=.045*sin(d.y*9.+k*20.); float r=(.11+.23*pow(rr.y,1.6)); float l=length(d);
      if(l<r){ float h=sqrt(1.-l*l/(r*r)); float m=smoothstep(r,r*.90,l); a=vec3(mix(a.xy,d/r*(1.-h*.55),m),max(a.z,m)); } } }
  // running drops, each with a trail above it
  for(int L=0;L<2;L++){ float fl=float(L); float sc=mix(3.6,6.1,fl); float id=floor(p.x*sc+fl*3.); float r1=h11(id*3.3+fl*9.); if(r1<.30) continue;
    float cx=(id+.5+(h11(id*7.1+fl)-.5)*.5-fl*3.)/sc+.012*sin(p.y*15.+id*3.)+.005*sin(p.y*41.+id); float hy=.14+.66*h11(id*5.7+fl*3.); vec2 d=vec2(p.x-cx,p.y-hy); float R0=.017+.008*r1;
    vec2 e=d; e.y*=d.y>0.?.52:1.; float l=length(e)/R0; float tw=R0*.55*smoothstep(.66,.0,d.y);
    if(d.y>0.&&abs(d.x)<tw){ float t=d.x/tw; float m=smoothstep(1.,.55,abs(t))*smoothstep(.62,.0,d.y)*.9; a=vec3(mix(a.xy,vec2(t*.55,0.),m),max(a.z*(1.-m),m*.8)); }
    if(l<1.){ float h=sqrt(1.-l*l); float m=smoothstep(1.,.90,l); a=vec3(mix(a.xy,e/R0*(1.-h*.5),m),max(a.z,m)); } }
  return a; }
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y; vec2 p = vec2(uv.x*asp, uv.y);
  vec3 dr=drops(p); vec3 back=city(p)*.92;
  vec3 refr=city(vec2(p.x,1.02-p.y*.86)-dr.xy*.40)*1.55+vec3(.040,.055,.080)*(.4-dr.y);
  float hl=pow(max(dot(normalize(vec3(dr.xy,.62)),normalize(vec3(-.45,.62,.64))),0.),34.);
  vec3 col=mix(back,refr+hl*.55,dr.z); float ao=1.-smoothstep(.60,1.02,length(dr.xy)*1.2)*.70; col=mix(col,col*ao,dr.z*.75);
  col=1.-exp(-col*1.9);
  col*=frame(uv);
  o = stored(col);
}
