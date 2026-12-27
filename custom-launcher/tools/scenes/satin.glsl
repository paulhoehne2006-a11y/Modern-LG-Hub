// folded satin, lit from the upper right. R = diffuse light, G = light from the other side, B = highlights
float field(vec2 p){
  vec2 q = p*1.05 + vec2(3.1, .4);
  for (int i=1;i<6;i++){ float f=float(i);
    q.x += .62/f*sin(f*1.35*q.y + 1.7 + .9*f);
    q.y += .52/f*cos(f*1.55*q.x + .6 + 1.3*f);
  }
  return sin(q.x*1.35 + q.y*1.05);
}
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y;
  vec2 p = vec2(uv.x*asp, uv.y); p = rot(-.42)*p*1.02; p.y *= 1.45;
  float e = .0022;
  float h = field(p), hx = field(p+vec2(e,0.)), hy = field(p+vec2(0.,e));
  vec3 n = normalize(vec3(-(hx-h)/e*.42, -(hy-h)/e*.42, 1.));
  vec3 L1 = normalize(vec3(.55,.62,.52)), L2 = normalize(vec3(-.75,-.25,.45)), V = vec3(0,0,1);
  float d1 = max(dot(n,L1),0.), d2 = max(dot(n,L2),0.);
  float s1 = pow(max(dot(reflect(-L1,n),V),0.), 26.), s2 = pow(max(dot(reflect(-L2,n),V),0.), 18.);
  float ao = .35 + .65*smoothstep(-1.,.6,h);
  vec3 col = vec3(pow(d1,1.7)*.72*ao + s1*.35, pow(d2,1.5)*.62*ao + s2*.3, s1*.85 + s2*.2);
  col *= frame(uv)*(1.-.22*smoothstep(.78,1.,uv.y));
  o = stored(col);
}
