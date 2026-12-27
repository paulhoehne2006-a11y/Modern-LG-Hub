// a projector beam in haze: light comes from the upper right, dust floats in it. R = main, G = second, B = hot core + dust
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y;
  vec2 p = vec2(uv.x*asp, uv.y);
  vec2 s = vec2(asp*1.02, 1.10);
  vec2 q = p-s; float r = length(q); float a = atan(-q.y,-q.x);       // 0 = to the left, + = down
  vec3 col = vec3(0.);
  float ac = .46;
  float cone = smoothstep(.40,.0,abs(a-ac));
  // shafts inside the beam
  float sh = 0.;
  for(int i=0;i<4;i++){ float f=float(i); sh += pow(vn(vec2(a*(9.+f*13.)+f*7.3, f*3.1)),2.2)/(1.+f*.5); }
  float haze = .45+.75*fbm(p*vec2(1.6,2.2)+vec2(2.,5.))*fbm(p*3.3+8.);
  float I = cone*(.25+.95*sh)*haze*exp(-r*.42)*1.9;
  float edge = exp(-abs(abs(a-ac)-.36)*46.)*exp(-r*.7);
  float w = smoothstep(.12,.80,a);
  col.r += I*(1.-.85*w) + edge*.10; col.g += I*(.15+w) + edge*.08;
  col.b += pow(cone,5.)*exp(-r*1.25)*(.5+.8*sh)*.95 + exp(-r*3.6)*1.6;
  col.r += exp(-r*1.5)*.6; col.g += exp(-r*1.0)*.22;
  // dust, some of it out of focus
  for(int L=0;L<4;L++){ float fl=float(L); float sc = mix(30.,7.,fl/3.); vec2 g=p*sc+fl*9.1, id=floor(g); vec2 rr=h22(id+fl*17.3);
    vec2 f=(fract(g)-.5-(rr-.5)*.7)/sc*R.y; float m=pow(h21(id*1.9+fl),7.); float bl=mix(.9,9.,fl/3.)*(0.6+rr.x);
    float disc = L<2 ? exp(-dot(f,f)/(2.*bl*bl)) : smoothstep(bl+1.5,bl-1.5,length(f))*.20;
    float lit = cone*exp(-r*.35);
    col.b += disc*m*lit*1.15; col.r += disc*m*lit*.7; }
  col = 1.-exp(-col*1.25);
  col *= frame(uv);
  o = stored(col);
}
