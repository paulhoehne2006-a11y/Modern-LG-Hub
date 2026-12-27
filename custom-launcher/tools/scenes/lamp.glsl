// a glass globe lamp in front of a plaster wall. R = lamp light, G = moonlight through a window, B = hot core
float plaster(vec2 p){ return fbm(p*7.)*.55 + fbm(p*26.+3.)*.30 + vn(p*95.)*.15; }
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y; vec2 p = vec2(uv.x*asp, uv.y);
  vec3 S = vec3(asp*.745, .545, .27); float rad = .172;
  float e = .0016; float h = plaster(p), hx = plaster(p+vec2(e,0)), hy = plaster(p+vec2(0,e));
  vec3 n = normalize(vec3(-(hx-h)/e*.016, -(hy-h)/e*.016, 1.));
  vec3 col = vec3(0.);
  // wall lit by the globe
  vec3 l = S - vec3(p,0.); float d = length(l);
  float ir = max(dot(n,l/d),0.)/(d*d+.03);
  float alb = .86 + .22*(h-.5);
  float wall = ir*alb*.098;
  col.r += wall; col.b += pow(ir*.042,2.2)*.22;
  // moonlight: a window on the wall
  vec2 w = (p - vec2(asp*.50,.52)); w.x += (w.y)*.55; w.y -= w.x*.10;
  vec2 pane = abs(w/vec2(.60,.40)); float win = smoothstep(1.03,.95,pane.x)*smoothstep(1.03,.95,pane.y);
  win *= smoothstep(.010,.028,abs(w.x))*smoothstep(.010,.028,abs(w.y+.02));
  win *= smoothstep(.010,.028,abs(abs(w.x)-.30));
  float moon = max(dot(n, normalize(vec3(-.75,.5,.55))),0.);
  col.g += (win*.62+.085)*moon*alb*(.55+.45*smoothstep(1.1,.2,length(w)));
  // shadow of the globe in the moonlight
  vec2 sh = p - S.xy - vec2(.13,-.09); col.g *= 1.-.72*smoothstep(rad*1.12, rad*.90, length(sh));
  // the globe
  vec2 g = p-S.xy; float r = length(g); float in_ = smoothstep(rad+.0016, rad-.0016, r);
  float z = sqrt(max(rad*rad-r*r,0.))/rad;
  vec3 gn = vec3(g/rad, z);
  float body = .62+.38*pow(z,.7);
  float mr = pow(1.-z,3.)*.55 + pow(max(dot(gn,normalize(vec3(-.55,.62,.56))),0.),38.)*1.1 + max(dot(gn,normalize(vec3(-.7,.5,.4))),0.)*.10;
  vec3 globe = vec3(body*1.25, mr*.75+.03, pow(z,1.15)*.92);
  col = mix(col, globe, in_);
  // halo in the air
  float hal = exp(-max(r-rad,0.)*7.5)*(1.-in_); col.r += hal*.42; col.b += exp(-max(r-rad,0.)*30.)*(1.-in_)*.30;
  // cable
  float cab = smoothstep(.0032,.0012,abs(p.x-S.x))*step(S.y+rad*.99,p.y); col = mix(col, vec3(.05,.10,.0), cab*.92);
  float cap = smoothstep(.030,.027,abs(p.x-S.x))*smoothstep(S.y+rad*.965,S.y+rad*.975,p.y)*smoothstep(S.y+rad*1.12,S.y+rad*1.11,p.y);
  col = mix(col, vec3(.10,.16,.0), cap);
  col = 1.-exp(-col*1.35);
  col *= frame(uv);
  o = stored(col);
}
