// city lights far out of focus. R = main, G = second, B = warm white lights
float disc(vec2 d, float r, float e){ float l=length(d); return smoothstep(r+e,r-e,l)*(.50+.62*smoothstep(r*.40,r,l)); }
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y; vec2 p = vec2(uv.x*asp, uv.y)*800.;
  vec3 col = vec3(0.);
  for(int L=0;L<5;L++){ float fl=float(L); float cell=mix(58.,330.,pow(fl/4.,1.4));
    vec2 g=p/cell+fl*3.7, id=floor(g);
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 j=id+vec2(x,y); vec2 rr=h22(j+fl*23.1); float k=h21(j*2.3+fl*5.);
      if(k<mix(.42,.30,fl/4.)) continue; vec2 ce=(j+.12+.76*rr-fl*3.7)*cell; float rad=cell*(.12+.30*rr.y*rr.y);
      float v=ce.y/800.; float line=.52+.12*sin(ce.x/800.*1.9+.6); float band=exp(-pow((v-line)*mix(4.6,2.1,fl/4.),2.));
      float I=disc(p-ce,rad,mix(1.3,rad*.30,fl/4.))*band*(.12+.88*pow(rr.x,1.8))*mix(.95,.22,fl/4.);
      float t=h21(j*4.1+fl); if(t<.50) col.r+=I; else if(t<.80) col.g+=I; else col.b+=I*1.05; } }
  float h=exp(-pow((uv.y-.52)*2.4,2.)); col.r+=h*.10; col.g+=h*.07;
  col = 1.-exp(-col*1.9);
  col *= frame(uv);
  o = stored(col);
}
