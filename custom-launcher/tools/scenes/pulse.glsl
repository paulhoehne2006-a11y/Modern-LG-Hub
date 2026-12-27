// a landscape of light points moved by sound. R = main, G = second, B = hot points on the crests
float hgt(vec2 p){
  float r = length(p-vec2(1.0,3.0));
  float ring = .62*cos(r*3.0)*exp(-r*.42);
  return ring + .16*sin(p.x*1.5+p.y*1.1+.6) + .15*(vn(p*1.1+3.)-.5) + .05*sin(p.x*4.3-p.y*3.1);
}
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y;
  vec3 col = vec3(0.);
  vec2 s = vec2((uv.x-.60)*asp, uv.y-.90);
  for (int j=0;j<120;j++){
    float z = 1.15 + float(j)*.062;
    float persp = 1./z;
    float wx = s.x*z;
    float st = .062;
    float gx = floor(wx/st+.5)*st;
    for (int k=-1;k<=1;k++){
      float cx = gx + float(k)*st;
      float y = hgt(vec2(cx, z));
      vec2 sp = vec2(cx*persp, (y*.72-1.02)*persp);
      vec2 d = (s-sp)*R.y;
      float lit = smoothstep(-.35,.60,y);
      float rad = 3.1*persp*(1.+1.7*lit);
      float blur = .75 + 1.6*abs(z-3.0)*.30;
      float g = smoothstep(rad+blur, rad-blur, length(d)) * (rad*rad)/((rad+blur*.55)*(rad+blur*.55));
      float fog = exp(-(z-1.15)*.16);
      float side = smoothstep(-1.9,2.3,cx);
      col.r += g*(.20+1.7*lit*lit)*fog*(1.-.75*side);
      col.g += g*(.20+1.6*lit*lit)*fog*side;
      col.b += g*pow(lit,4.)*fog*1.5;
      float gl = exp(-length(d)*.085)*lit*lit*lit*.030*fog;      // glow around the bright points
      col.r += gl*(1.-.7*side); col.g += gl*side;
    }
  }
  float halo = exp(-pow(length((uv-vec2(.70,.44))*vec2(1.35,1.9)),2.)*5.);
  col.r += halo*.15; col.g += halo*.13;
  col = 1.-exp(-col*1.45);
  col *= frame(uv);
  o = stored(col);
}
