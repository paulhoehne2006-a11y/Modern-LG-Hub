// folded glass foil, every fold splits the light into its colours; full colour
float field(vec2 p){
  vec2 q = p*.92 + vec2(7.3, 2.1);
  for (int i=1;i<6;i++){ float f=float(i); q.x += .60/f*sin(f*1.30*q.y + 2.2 + .8*f); q.y += .50/f*cos(f*1.50*q.x + 1.1 + 1.2*f); }
  return sin(q.x*1.25 + q.y*1.0);
}
vec3 film(float t){ return .5+.5*cos(6.28318*(t+vec3(.0,.33,.67))); }
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y;
  vec2 p = vec2(uv.x*asp, uv.y); p = rot(-.50)*p*1.05; p.y *= 1.4;
  float e=.0022; float h=field(p), hx=field(p+vec2(e,0.)), hy=field(p+vec2(0.,e));
  vec3 n=normalize(vec3(-(hx-h)/e*.40,-(hy-h)/e*.40,1.)); vec3 V=vec3(0,0,1);
  vec3 L1=normalize(vec3(.50,.66,.52)), L2=normalize(vec3(-.72,-.30,.45));
  float d1=max(dot(n,L1),0.), d2=max(dot(n,L2),0.);
  float s1=pow(max(dot(reflect(-L1,n),V),0.),30.), s2=pow(max(dot(reflect(-L2,n),V),0.),20.);
  float fres=pow(1.-n.z,1.6);
  vec3 irid=film(.58*h+1.25*fres+uv.x*.55+.12);
  irid=mix(vec3(dot(irid,vec3(.33))),irid,1.25);
  float ao=.35+.65*smoothstep(-1.,.6,h);
  vec3 col=vec3(.80,.86,1.)*(pow(d1,1.8)*.34+pow(d2,1.6)*.10)*ao + irid*(fres*.95+pow(d1,2.)*.42+pow(d2,1.5)*.34)*ao*.80 + vec3(1.)*(s1*.85+s2*.35);
  col=1.-exp(-col*1.25);
  col*=frame(uv);
  o = stored(col);
}
