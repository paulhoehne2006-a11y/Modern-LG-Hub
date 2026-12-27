// glass panels standing in a row, lit from the side. R = main, G = second, B = edges
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y; vec2 p = vec2(uv.x*asp, uv.y);
  vec3 col = vec3(0.);
  p.x += (p.y-.5)*.42;                                   // slanted
  float n = 15.;
  for(int i=0;i<15;i++){ float f=float(i); float t=f/(n-1.);
    float x0 = mix(.78,2.86,t) + .03*sin(f*2.1);
    float w = .17 + .09*sin(f*1.7+1.);
    float top = .99 - .20*(.5+.5*sin(f*1.3+.6)), bot = .10 + .16*(.5+.5*sin(f*.9+2.));
    float d = p.x-x0;
    float in_ = step(0.,d)*step(d,w)*smoothstep(bot-.004,bot+.004,p.y)*smoothstep(top+.004,top-.004,p.y);
    float shade = pow(1.-d/w, 1.5);
    float vy = smoothstep(bot,top,p.y);
    float I = in_*(.05 + .60*shade*mix(.35,1.,vy))*(.45+.55*h11(f*5.1));
    float m = .5+.5*sin(f*.8+p.y*2.4);
    col.r += I*mix(1.,.25,m); col.g += I*mix(.2,1.,m);
    float ed = exp(-abs(d)*R.y/1.1)*smoothstep(bot,bot+.02,p.y)*smoothstep(top,top-.02,p.y);
    col.b += ed*(.18+.85*pow(vy,1.6))*(.4+.6*h11(f*2.7));
    float edt = exp(-abs(p.y-top)*R.y/1.1)*step(0.,d)*step(d,w); col.b += edt*.55*shade;
  }
  float g = exp(-pow(length((uv-vec2(.80,.80))*vec2(1.1,1.4)),2.)*4.); col.r += g*.22; col.g += g*.12;
  col = 1.-exp(-col*2.1);
  col *= frame(uv);
  o = stored(col);
}
