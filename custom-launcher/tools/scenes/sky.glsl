// volumetric clouds; full colour. uniforms: cov, sunx, suny, mode (0 day, 1 dusk, 2 overcast, 3 night, 4 storm)
uniform float cov, sunx, suny, mode, thick, seed;
float dens(vec3 p){
  float b = fbm3(p*vec3(.42,.75,.42)+vec3(seed,0.,seed*2.));
  float d = b - (1.-cov);
  float hgt = (p.y-1.5)/1.9;                                   // slab 1.5 .. 3.4
  d -= pow(abs(hgt*2.-.75),2.)*.22;
  if (d<=-.12) return 0.;
  d -= (1.-fbm3(p*vec3(2.6,3.2,2.6)+7.))*.155;
  return clamp(d*thick,0.,1.);
}
float hg(float c,float g){ return (1.-g*g)/pow(1.+g*g-2.*g*c,1.5)*.0796; }
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y;
  vec2 s = vec2((uv.x-.5)*asp, uv.y-.12);
  vec3 rd = normalize(vec3(s.x, s.y*.92+.10, 1.55));
  vec3 sun = normalize(vec3((sunx-.5)*asp, (suny-.12)*.92+.10, 1.55));
  vec3 top, hor, sunc; float amb, exp_;
  if (mode<.5)      { top=vec3(.016,.125,.47); hor=vec3(.13,.40,.86); sunc=vec3(1.,.93,.80)*1.25; amb=.50; exp_=1.12; }
  else if (mode<1.5){ top=vec3(.045,.055,.20); hor=vec3(.98,.38,.16); sunc=vec3(1.,.50,.22)*1.75; amb=.20; exp_=1.20; }
  else if (mode<2.5){ top=vec3(.10,.13,.18); hor=vec3(.26,.31,.38); sunc=vec3(.80,.86,.95)*.70; amb=.34; exp_=1.0; }
  else if (mode<3.5){ top=vec3(.006,.012,.034); hor=vec3(.022,.040,.085); sunc=vec3(.55,.68,1.)*.50; amb=.052; exp_=1.25; }
  else              { top=vec3(.020,.024,.045); hor=vec3(.055,.065,.11); sunc=vec3(.62,.62,1.)*.34; amb=.045; exp_=1.25; }
  float mu = max(dot(rd,sun),0.);
  vec3 sky = mix(hor, top, pow(clamp(rd.y*1.75,0.,1.),.62));
  sky += sunc*(pow(mu,9.)*.16+pow(mu,60.)*.22)*(mode<.5?.45:1.);
  if (mode<1.5) { float r=length(s-vec2((sunx-.5)*asp,suny-.12)); sky += sunc*(.0024/(r*r+.00034) + exp(-r*4.2)*.26); }   // round, no hard edge
  if (mode>2.5 && mode<3.5){                                            // moon + stars
    vec2 m=(s-vec2((sunx-.5)*asp,suny-.12)); float r=length(m); float md=.052;
    float disc=smoothstep(md+.0016,md-.0016,r); float cr=smoothstep(md*1.02,md*.96,length(m-vec2(-.030,.012)));
    vec2 sp=vec2(uv.x*asp,uv.y); float st=0.; for(int L=0;L<3;L++){ float sc=34.+float(L)*44.; vec2 g=sp*sc,id=floor(g); vec2 rr=h22(id+float(L)*31.7); vec2 f=fract(g)-.5-(rr-.5)*.8;
      float k=pow(h21(id*1.7+float(L)),34.); st+=exp(-dot(f,f)*R.y*R.y/(sc*sc)/(.42+1.5*k))*k; }
    sky += st*vec3(.8,.9,1.)*(1.-disc); sky += vec3(1.,.96,.88)*disc*(1.-.965*cr)*1.25 + vec3(.5,.62,1.)*exp(-r*9.)*.16;
  }
  // march
  float t0=(1.5)/max(rd.y,.02), t1=(3.4)/max(rd.y,.02); t1=min(t1,t0+17.);
  vec3 acc=vec3(0.); float T=1.; const int N=120;
  float dt=(t1-t0)/float(N); float t=t0+dt*(.25+.5*h21(gl_FragCoord.xy));
  float ph=mix(hg(dot(rd,sun),.62),hg(dot(rd,sun),-.18),.42)*7.5;
  if (rd.y>.02) for(int i=0;i<N;i++){
    vec3 p=rd*t; float d=dens(p);
    if (d>.004){
      float ld=0.; vec3 lp=p; for(int j=0;j<5;j++){ lp+=sun*.17*(1.+float(j)*.55); ld+=dens(lp)*.17*(1.+float(j)*.55); }
      float beer=exp(-ld*5.2); float pow_=1.-exp(-ld*9.-d*2.);
      float hh=clamp((p.y-1.5)/1.9,0.,1.);
      vec3 L=sunc*(beer*.86+exp(-ld*1.3)*.22)*ph*mix(1.,pow_*1.6,.45) + mix(hor,top,.35)*amb*(.45+1.1*hh);
      if (mode>3.5){ float fl=exp(-pow(length((p.xz/p.z-vec2((sunx-.5)*asp/1.55,1.))*vec2(1.7,0.)),2.)*3.2); L+=vec3(.50,.52,1.)*fl*.40*(1.-.45*hh); }
      float a=1.-exp(-d*dt*5.2); float fog=exp(-max(t-5.,0.)*.055);
      acc+=T*a*mix(sky*.85,L,fog); T*=1.-a; if(T<.012) break;
    }
    t+=dt;
  }
  vec3 col=sky*T+acc;
  if (mode>3.5){                                                         // the bolt
    vec2 b=vec2((uv.x-sunx)*asp, uv.y); float x=0.,am=.10,fq=2.2; for(int i=0;i<6;i++){ x+=(vn(vec2(b.y*fq*3.+float(i)*7.3,3.3))-.5)*am; am*=.56; fq*=2.1; }
    float dd=abs(b.x-x); float v=smoothstep(.985,.80,uv.y)*smoothstep(.08,.20,uv.y); float w=mix(.7,2.2,smoothstep(.1,.9,uv.y));
    col+=vec3(.86,.88,1.)*(exp(-dd*R.y/w)*2.3+exp(-dd*46.)*.36+exp(-dd*9.)*.13)*v;
    float x2=x-.05-(.62-b.y)*.46+ (vn(vec2(b.y*21.,8.))-.5)*.045; float d2=abs(b.x-x2); float v2=smoothstep(.62,.60,uv.y)*smoothstep(.24,.44,uv.y);
    col+=vec3(.80,.82,1.)*(exp(-d2*R.y/.95)*1.15+exp(-d2*60.)*.14)*v2;
  }
  col=1.-exp(-col*exp_*1.55);
  col=pow(col,vec3(1.12));
  col*=frame(uv);
  o = stored(col);
}
