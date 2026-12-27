// three pendant lamps in a room: R, G and B are one lamp each, coloured on its own
float plaster(vec2 p){ return fbm(p*7.)*.55 + fbm(p*26.+3.)*.30 + vn(p*95.)*.15; }
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y; vec2 p = vec2(uv.x*asp, uv.y);
  float e = .0016; float h = plaster(p), hx = plaster(p+vec2(e,0)), hy = plaster(p+vec2(0,e));
  vec3 n = normalize(vec3(-(hx-h)/e*.016, -(hy-h)/e*.016, 1.));
  float alb = .86 + .22*(h-.5);
  vec3 col = vec3(0.);
  vec3 lx = vec3(asp*.52, asp*.715, asp*.90), ly = vec3(.70,.56,.76), rr = vec3(.088,.118,.080);
  for(int i=0;i<3;i++){
    vec2 c = vec2(lx[i],ly[i]); float rad = rr[i];
    // a dome shade: light goes down, a little up through the top
    vec3 L = vec3(c,.20)-vec3(p,0.); float d=length(L); float down = smoothstep(.10,.78,(c.y-p.y)/length(p-c+1e-4)); down *= .30+.70*down;
    float up = pow(smoothstep(.55,1.,(p.y-c.y)/length(p-c+1e-4)),2.)*.55;
    float ir = max(dot(n,L/d),0.)/(d*d+.02)*(down+up);
    float v = ir*alb*.060;
    vec2 q = p-c; float dome = max(length(q)-rad, -q.y);                      // half disc, flat side down
    float in_ = smoothstep(.0014,-.0014,dome);
    float mouth = exp(-pow(q.y/.0085,2.))*smoothstep(rad*1.0,rad*.90,abs(q.x));
    float bulb = exp(-pow(length(q-vec2(0.,-.004))/.030,2.));
    float rim = smoothstep(.004,.0,abs(length(q)-rad))*step(0.,q.y);
    float cab = smoothstep(.0028,.0010,abs(q.x))*step(rad*.98,q.y);
    float own = v;
    own = mix(own, .035+.10*rim+.05*smoothstep(.0,1.,q.y/rad), in_);
    own = mix(own, .03, cab*.9);
    own += mouth*1.7 + bulb*1.1 + exp(-length(q*vec2(1.,1.2))*9.)*.30*(1.-in_)*smoothstep(-.05,.75,-q.y/(length(q)+.02));
    for(int k=0;k<3;k++) if(k==i) col[k]+=own; else col[k]=mix(col[k],0.,max(in_,cab*.9));
  }
  col = 1.-exp(-col*1.45);
  col *= smoothstep(.16,.46,uv.x)*smoothstep(.0,.40,uv.y);
  o = stored(col);
}
