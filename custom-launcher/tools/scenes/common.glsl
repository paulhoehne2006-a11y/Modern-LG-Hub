uniform vec2 R;
out vec4 o;
#define PI 3.14159265
float h11(float n){ return fract(sin(n*127.1)*43758.5453); }
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
vec2 h22(vec2 p){ float n = h21(p); return vec2(n, h21(p+n+17.17)); }
float h31(vec3 p){ p = fract(p*.3183099+.1); p *= 17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float vn3(vec3 x){ vec3 p=floor(x), f=fract(x); f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(mix(h31(p),h31(p+vec3(1,0,0)),f.x),mix(h31(p+vec3(0,1,0)),h31(p+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(p+vec3(0,0,1)),h31(p+vec3(1,0,1)),f.x),mix(h31(p+vec3(0,1,1)),h31(p+vec3(1,1,1)),f.x),f.y),f.z); }
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }
float fbm(vec2 p){ float a=.5, s=0.; for(int i=0;i<6;i++){ s+=a*vn(p); p=rot(.63)*p*2.03+11.7; a*=.5; } return s; }
float fbm3(vec3 p){ float a=.5, s=0.; for(int i=0;i<5;i++){ s+=a*vn3(p); p=p.yzx*2.03+vec3(11.7,3.1,7.7); a*=.5; } return s; }

// the files hold square roots (stage.js squares them again): the dark parts, most of every picture, get far more steps
// that way and stay free of blocks on an OLED in a dark room
vec4 stored(vec3 c){ return vec4(sqrt(clamp(c, 0., 1.)), 1.); }

// the left part stays black for the text, the bottom fades out behind the first row of cards
float frame(vec2 uv){ return pow(smoothstep(.20,.64,uv.x),1.35) * smoothstep(.0,.40,uv.y); }
