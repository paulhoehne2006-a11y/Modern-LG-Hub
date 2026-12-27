// snowfall at dusk over rolling hills
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y; vec2 p = vec2(uv.x*asp, uv.y);
  vec3 col = mix(vec3(.16,.26,.46), vec3(.030,.055,.13), pow(uv.y,.55));
  col += vec3(.75,.55,.50)*.20*exp(-pow((uv.y-.36)*5.,2.))*smoothstep(.3,1.,uv.x);
  // hills, each layer brighter and closer
  for(int i=0;i<4;i++){ float f=float(i); float h=.40-.075*f+.055*sin(p.x*(1.5+f*.5)+f*2.4)+.03*sin(p.x*(3.7+f)+f*5.1)+.012*(vn(vec2(p.x*9.,f*3.))-.5)*(3.-f);
    float m=smoothstep(.0016,-.0016,p.y-h); float sh=.55+.45*vn(vec2(p.x*2.3+f*4.,p.y*7.));
    vec3 c=mix(vec3(.10,.17,.31),vec3(.34,.45,.66),f/3.)*sh*(.72+.6*smoothstep(-.10,0.,p.y-h));
    // fir trees on the ridges
    if(i<3){ float s=mix(52.,24.,f/2.); float id=floor(p.x*s); float r=h11(id+f*77.); if(r>.42){ float cx=(id+.5+(r-.7)*.6)/s; float th=(.55+.9*h11(id*3.1+f))*mix(.036,.095,f/2.); float base=.40-.075*f+.055*sin(cx*(1.5+f*.5)+f*2.4)+.03*sin(cx*(3.7+f)+f*5.1);
      float v=(p.y-base+.006)/th; float wd=(1.-v)*.30*th*(.80+.35*fract(v*4.5)); float tr=step(0.,v)*step(v,1.)*smoothstep(wd+.001,wd-.001,abs(p.x-cx)); col=mix(col,mix(vec3(.035,.065,.13),vec3(.025,.045,.085),f/2.)*(1.+.9*smoothstep(.35,1.,fract(v*4.5))),tr*.96); } }
    col=mix(col,c,m); col=mix(col,vec3(.14,.22,.38),.10*(1.-f/3.)); }
  // flakes at five depths, the closest far out of focus
  for(int L=0;L<6;L++){ float fl=float(L); float sc=mix(44.,3.6,pow(fl/5.,.62)); vec2 g=p*sc; g.x+=.35*sin(p.y*5.+fl*2.)+g.y*.16; g+=fl*13.7; vec2 id=floor(g);
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 j=id+vec2(x,y); vec2 rr=h22(j+fl*19.3); float k=h21(j*1.9+fl*3.); if(k<.70) continue;
      vec2 d=(g-j-.12-.76*rr)/sc*R.y; float rad=mix(.9,20.,pow(fl/5.,1.7))*(.55+.8*rr.y); float bl=rad*.42+.5; float fk=smoothstep(rad+bl,rad-bl,length(d));
      col+=vec3(.82,.90,1.)*fk*mix(.80,.10,pow(fl/5.,.8))*(.20+2.6*(k-.70)); } }
  col=1.-exp(-col*1.75);
  col*=frame(uv);
  o = stored(col);
}
