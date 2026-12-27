// ridges in the fog
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y; vec2 p = vec2(uv.x*asp, uv.y);
  vec2 sun=vec2(asp*.80,.74); float r=length(p-sun);
  vec3 sky=mix(vec3(.34,.41,.47),vec3(.13,.17,.22),smoothstep(.35,1.,uv.y)); sky+=vec3(1.,.90,.76)*(exp(-r*r*620.)*.50+exp(-r*5.)*.26+exp(-r*1.8)*.12);
  vec3 col=sky;
  for(int i=0;i<7;i++){ float f=float(i), t=f/6.;
    float h=.70-.088*f; float amp=mix(.12,.055,t); float x=p.x*(1.05+f*.22)+f*7.7; float rg=0.,a=1.,fr=1.; for(int k=0;k<6;k++){ rg+=a*(1.-abs(2.*vn(vec2(x*fr,f*5.+float(k)))-1.)); a*=.47; fr*=2.05; } h+=amp*(rg-1.05);
    float d=p.y-h; float m=smoothstep(.0013,-.0013,d);
    vec3 rock=mix(vec3(.23,.29,.35),vec3(.018,.026,.036),pow(t,.75)); rock+=vec3(1.,.88,.72)*.05*exp(-r*1.6)*(1.-t);
    float mist=smoothstep(-.02,-.17,d)*mix(.92,.45,t)*(.72+.56*fbm(vec2(p.x*1.6+f*3.,p.y*4.-f)));
    vec3 c=mix(rock,mix(vec3(.36,.42,.48),vec3(.14,.18,.22),t),clamp(mist,0.,1.));
    col=mix(col,c,m); }
  float band=fbm(vec2(p.x*1.1+3.,p.y*4.2)); col=mix(col,vec3(.36,.42,.47),smoothstep(.45,.85,band)*.30*smoothstep(.85,.35,uv.y));
  col=1.-exp(-col*1.55);
  col*=frame(uv);
  o = stored(col);
}
