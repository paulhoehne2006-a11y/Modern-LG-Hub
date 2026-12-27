// flight through a neon tunnel. R = main, G = second, B = hot tubes
float box(vec2 p, vec2 b, float r){ vec2 q=abs(p)-b+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y;
  vec2 c = vec2(.73*asp,.60); vec2 p = vec2(uv.x*asp, uv.y)-c;
  vec3 col = vec3(0.);
  for(int i=0;i<34;i++){
    float f=float(i); float z = .42 + f*.21 + .02*sin(f*2.3);
    vec2 off = vec2(.16*sin(z*.62+.4), .07*cos(z*.8));               // the tunnel bends
    vec2 q = rot(.030*z-.05)*(p - off*(1.-1./z))*z;
    float d = box(q, vec2(1.02,.60), .17);
    float px = abs(d)/z*R.y;
    float on = pow(h11(f*3.7+2.),.6);
    float ang = atan(q.y,q.x);
    float seg = smoothstep(.15,.62,vn(vec2(ang*1.5+f*1.7,f*2.9)));    // light runs along the frame
    float fog = exp(-z*.30);
    float w = max(.8, 2.2/z);
    float line = exp(-px*px/(2.*w*w));
    float glow = exp(-px/(26./z+3.));
    float m = fract(f*.382);
    float I = on*seg*fog;
    col.r += (line*1.1+glow*.42)*I*(m<.62?1.:.18); col.g += (line*1.1+glow*.42)*I*(m<.62?.14:1.);
    col.b += line*I*.95;
  }
  // speed streaks on the walls
  float a = atan(p.y,p.x), r = length(p);
  float st = pow(vn(vec2(a*46.,3.)),5.)*pow(vn(vec2(a*46.,log(r)*2.2+5.)),1.4);
  col.r += st*r*1.9; col.b += st*r*.8;
  col.r += exp(-r*3.2)*.34; col.g += exp(-r*2.0)*.20; col.b += exp(-r*13.)*.7;
  col = 1.-exp(-col*1.5);
  col *= frame(uv);
  o = stored(col);
}
