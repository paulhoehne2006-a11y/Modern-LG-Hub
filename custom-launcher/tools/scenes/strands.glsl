// hanging light fibres with depth of field. R = main, G = second, B = hot cores
void main(){
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y;
  vec3 col = vec3(0.);
  for (int L=0; L<4; L++){
    float fl = float(L);
    float dens = mix(26., 120., fl/3.);
    float x0 = uv.x*asp + .035*sin(uv.y*3.1+fl*2.) + .012*sin(uv.y*9.+fl*5.);
    float x = x0*dens;
    for (int k=-2;k<=2;k++){
      float id = floor(x)+float(k);
      float r1 = h11(id*1.31+fl*71.3), r2 = h11(id*2.77+fl*13.1), r3 = h11(id*3.91+fl*37.7);
      float cx = id + .5 + (r1-.5)*.9;
      float sway = .55*sin(uv.y*(2.+3.*r2)+r3*6.28)*(.4+.6*r1);
      float d = (x - cx - sway)/dens*R.y;                 // distance in px
      float blur = mix(16., .9, fl/3.) * (.6+.9*r3);
      float g = exp(-d*d/(2.*blur*blur));
      float br = pow(r2, 3.2) * (1.2 - .5*fl/3.);
      float len = .10 + .75*r3;                            // how far it hangs down
      float v = smoothstep(len*.55-.10, 1.02, uv.y);
      float flick = .55 + .45*vn(vec2(uv.y*(5.+9.*r1), id*7.3+fl*31.));
      float I = g*br*v*flick;
      float mixc = smoothstep(.25,.75,h11(id*5.13+fl*9.7));
      col.r += I*(1.-mixc*.85)*.95; col.g += I*mixc*.9; col.b += I*g*br*.75*smoothstep(1.,3.,fl+.8);
    }
  }
  float glow = pow(smoothstep(-.1,1.1,uv.y),2.2);
  col.r += .16*glow; col.g += .05*glow;
  col = 1.-exp(-col*1.35);
  col *= frame(uv)*(.70+.30*smoothstep(1.12,.80,uv.x));
  o = stored(col);
}
