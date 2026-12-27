// a ring of light on a plaster wall (sockets). R = ring light, G = moonlight, B = hot core
float plaster(vec2 p){ return fbm(p*7.)*.55 + fbm(p*26.+3.)*.30 + vn(p*95.)*.15; }
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y; vec2 p = vec2(uv.x*asp, uv.y);
  vec2 c = vec2(asp*.745,.545); float rad = .235;
  float e = .0016; float h = plaster(p), hx = plaster(p+vec2(e,0)), hy = plaster(p+vec2(0,e));
  vec3 n = normalize(vec3(-(hx-h)/e*.016, -(hy-h)/e*.016, 1.));
  float alb = .86 + .22*(h-.5);
  vec2 q = p-c; float r = length(q); float d = abs(r-rad);
  vec3 col = vec3(0.);
  float ir = 0.;                                           // light of 40 points on the ring on the wall
  for(int i=0;i<40;i++){ float a=float(i)/40.*2.*PI; vec3 L=vec3(c+rad*vec2(cos(a),sin(a)),.045)-vec3(p,0.); float dd=length(L); ir += max(dot(n,L/dd),0.)/(dd*dd+.004); }
  ir /= 40.;
  col.r += ir*alb*.034;
  float tube = smoothstep(.0145,.0120,d); float core = exp(-pow(d/.0075,2.));
  col.r += tube*1.6; col.b += tube*.35 + core*.95 + exp(-d*34.)*.20;
  float moon = max(dot(n, normalize(vec3(-.75,.5,.55))),0.);
  vec2 w = (p - vec2(asp*.50,.52)); w.x += (w.y)*.55; w.y -= w.x*.10;
  vec2 pane = abs(w/vec2(.60,.40)); float win = smoothstep(1.03,.95,pane.x)*smoothstep(1.03,.95,pane.y);
  win *= smoothstep(.010,.028,abs(w.x))*smoothstep(.010,.028,abs(w.y+.02))*smoothstep(.010,.028,abs(abs(w.x)-.30));
  float ringsh = smoothstep(.030,.012,abs(length(q-vec2(.018,-.014))-rad));
  col.g += (win*.62+.085)*moon*alb*(1.-.6*ringsh);
  float a = atan(q.y,q.x); float bevel = tube*(.30+.70*pow(max(cos(a-2.35),0.),2.)); col.g = mix(col.g, bevel*.62, tube);
  col = 1.-exp(-col*1.35);
  col *= frame(uv);
  o = stored(col);
}
