// flowing sheets of light. R = main light, G = second light, B = hot edges
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y;
  vec2 p = vec2(uv.x*asp, uv.y);
  vec3 col = vec3(0.);
  float acc = 0.;
  for (int i=0;i<26;i++){
    float t = float(i)/25.;
    float seed = h11(float(i)*3.17+1.);
    // each sheet: a long curve running from the lower left to the upper right
    float x = p.x*.82 + t*.55;
    float c = .20 + t*.62 + .22*sin(x*1.55 + t*2.6 + .7) + .09*sin(x*3.4 - t*4.1 + 2.) + .035*sin(x*7.3 + t*9.);
    c += (vn(vec2(x*1.3, t*6.))-.5)*.12;
    float d = p.y - c;
    float w = .10 + .22*seed;
    float sheet = d > 0. ? exp(-d/w) : exp(d*R.y/3.2);      // soft above, crisp below
    float edge = exp(-abs(d)*R.y/1.5) * .9 + exp(-abs(d)*R.y/9.)*.20;
    float shade = .35 + .65*pow(.5+.5*sin(x*2.1 + t*7. + seed*6.), 1.6);
    float a = shade * (.35+.65*seed);
    col.r += sheet * a * .105 * (1.-.5*t);
    col.g += sheet * a * .105 * (.25+.9*t);
    col.b += edge * a * .16;
  }
  // more light to the right, black to the left and at the bottom
  col = pow(col, vec3(1.25))*1.55;
  col = 1. - exp(-col*2.6);
  col *= frame(uv);
  o = stored(col);
}
