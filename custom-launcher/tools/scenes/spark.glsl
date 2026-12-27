// a four-pointed star in a nebula (Gemini). R, G, B = blue, violet, pink part
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y; vec2 p = vec2(uv.x*asp, uv.y);
  vec2 c = vec2(asp*.735,.55); vec2 q = p-c; float r = length(q);
  vec3 col = vec3(0.);
  // nebula
  vec2 w = q*1.7; w += .75*vec2(fbm(w*1.3+2.), fbm(w*1.3+7.4))-.37; float a0 = atan(q.y,q.x);
  float neb = pow(fbm(w*1.9+3.),2.1)*1.9*exp(-r*1.15);
  float neb2 = pow(fbm(w*1.5+11.),2.3)*1.9*exp(-r*.95);
  float fil = pow(1.-abs(2.*fbm(w*2.6+5.)-1.),7.)*exp(-r*1.4)*.85;
  // hue runs across the star
  float t = clamp(.5+(q.x-q.y*.9)*.95+.25*(fbm(q*2.2)-.5),0.,1.);
  vec3 hue = vec3(smoothstep(.62,.08,t), 1.-abs(t-.5)*1.75, smoothstep(.42,.95,t)); hue=max(hue,0.);
  col += (neb*.80+neb2*.55+fil*.70)*hue;
  // the star: |x|^k + |y|^k = s^k with a glass edge
  float k=.56, s=.44; float f = pow(pow(abs(q.x)+1e-5,k)+pow(abs(q.y)+1e-5,k),1./k);
  float ff = f/s; float in_ = smoothstep(1.006,.994,ff);
  float edge = exp(-abs(ff-1.)*26.)*exp(-r*1.2);
  float body = in_*(.30+.95*pow(1.-ff,1.2)+.35*smoothstep(.80,1.,ff));
  col += body*hue*1.15 + edge*hue*.95;
  float gl = exp(-max(ff-1.,0.)*2.4)*(1.-in_); col += gl*hue*.50;
  float core = exp(-r*r*130.); col += core*vec3(.9,.9,.9);
  float fl = exp(-abs(q.y)*120.)*exp(-abs(q.x)*3.1)+exp(-abs(q.x)*120.)*exp(-abs(q.y)*4.2); col += fl*.42;
  for (int L=0;L<2;L++){ float sc=44.+float(L)*50.; vec2 g=p*sc,id=floor(g); vec2 rr=h22(id+float(L)*31.7); vec2 f2=fract(g)-.5-(rr-.5)*.8;
    float m=pow(h21(id*1.7+float(L)),16.); float st=exp(-dot(f2,f2)*R.y*R.y/(sc*sc)/(.6+1.7*m))*m; col+=st*.9*(1.-in_); }
  col = 1.-exp(-col*1.5);
  col *= frame(uv);
  o = stored(col);
}
