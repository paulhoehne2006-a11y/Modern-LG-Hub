// a planet with a lit rim and stars. R = atmosphere, G = outer glow, B = rim + stars
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y;
  vec2 p = vec2(uv.x*asp, uv.y);
  vec2 c = vec2(asp*.80, -1.02); float rad = 1.62;
  vec2 q = p-c; float r = length(q); float a = atan(q.x,q.y);
  float d = (r-rad);
  float sun = exp(-pow((a+.12)*1.9,2.));                    // brightest part of the rim
  float sunT = exp(-pow((a+.12)*7.5,2.));
  float outside = step(0.,d);
  vec3 col = vec3(0.);
  float atm = exp(-max(d,0.)*9.5)*outside, atm2 = exp(-max(d,0.)*2.6)*outside;
  col.r += atm*(.18+1.05*sun) ; col.g += atm2*(.06+.52*sun);
  float inner = exp(d*26.)*(1.-outside);
  col.r += inner*(.10+.85*sun);
  col.b += exp(-abs(d)*R.y/1.6)*(.05+1.3*sun) + exp(-abs(d)*R.y/9.)*sun*.55 + sunT*exp(-abs(d)*7.)*.75;
  // long soft rays from the sun on the rim
  vec2 sp = c + rad*vec2(sin(-.12),cos(-.12)); vec2 ds = p-sp;
  float ray = exp(-abs(ds.y)*22.)*exp(-abs(ds.x)*2.2)*.55; col.b += ray*.5; col.g += ray*.5;
  col.r += exp(-length(ds)*3.4)*.55; col.g += exp(-length(ds)*1.9)*.32;
  // surface: faint texture catching light
  float surf = (1.-outside)*pow(fbm(q*3.2+4.),2.)*exp(d*7.)*(.1+sun); col.g += surf*.9;
  // stars
  for (int L=0;L<3;L++){ float s = 38.+float(L)*46.; vec2 g = p*s, id = floor(g); vec2 rr = h22(id+float(L)*31.7);
    vec2 f = fract(g)-.5-(rr-.5)*.8; float m = pow(h21(id*1.7+float(L)),22.);
    float st = exp(-dot(f,f)*R.y*R.y/(s*s)/(.55+1.6*m))*m; col.b += st*outside*1.4*(1.-.8*atm2); col.g += st*outside*.4; }
  float neb = pow(fbm(p*1.7+vec2(3.,9.)),2.6)*outside; col.g += neb*.42*smoothstep(.35,.95,uv.x);
  col = 1.-exp(-col*1.5);
  col *= frame(uv);
  o = stored(col);
}
