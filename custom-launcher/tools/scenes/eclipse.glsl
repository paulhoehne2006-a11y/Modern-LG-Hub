// an eclipse: the light is still there, the disc is black (Display aus). R = corona, G = outer corona, B = rim
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y; vec2 p = vec2(uv.x*asp, uv.y);
  vec2 q = p-vec2(asp*.735,.55); float r=length(q), a=atan(q.y,q.x), rad=.235; float d=r-rad;
  float out_=smoothstep(-.001,.001,d);
  float ray=0.; vec2 dir=q/r; for(int i=0;i<5;i++){ float f=float(i); ray+=pow(vn(dir*(3.2+f*4.1)+f*9.+r*.35),2.2)/(1.+f*.42); }
  float side=.42+.58*pow(.5+.5*cos(a-.95),1.4);
  vec3 col=vec3(0.);
  col.r+=exp(-d*7.2)*(.25+.92*ray)*side*out_*1.05; col.g+=exp(-d*2.6)*(.16+.66*ray)*side*out_*.72;
  col.b+=exp(-abs(d)*R.y/1.9)*(.18+.9*side)+exp(-max(d,0.)*42.)*side*out_*.62;
  float dia=exp(-length(q-rad*vec2(cos(.95),sin(.95)))*17.); col.b+=dia*1.1; col.r+=exp(-length(q-rad*vec2(cos(.95),sin(.95)))*6.)*.55*out_;
  for (int L=0;L<3;L++){ float s=38.+float(L)*46.; vec2 g=p*s,id=floor(g); vec2 rr=h22(id+float(L)*31.7); vec2 f=fract(g)-.5-(rr-.5)*.8;
    float m=pow(h21(id*1.7+float(L)),26.); float st=exp(-dot(f,f)*R.y*R.y/(s*s)/(.55+1.6*m))*m; col.b+=st*out_*.9; }
  col=1.-exp(-col*1.5);
  col*=frame(uv);
  o = stored(col);
}
