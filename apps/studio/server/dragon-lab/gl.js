// Dragon Visual Lab — WebGL2 renderer. One canvas, one context, every panel drawn into its own viewport, four
// passes per panel exactly like OBS stacks them: background, BACK source (body), the real webcam, FRONT source
// (webcam frame, then head + tail). The shader never stores a colour: base colour, shades, light, grain, halo and the
// eye are derived at draw time from the artist's masks (line, fill, eye) and precomputed maps — recolourable.
// The drawing is placed (scale around an anchor, position) by one transform shared by every layer; the colour
// treatment (chroma.js) is laid on the body by the coordinate along the dragon (tS: distance from the eye).
import { CP } from './chroma.js';

export const P = [
  'cel1',
  'cel2',
  'highlight',
  'lightAngle',
  'celOffset',
  'celSoft',
  'grain',
  'pool',
  'paper',
  'pencil',
  'lineVar',
  'boil',
  'halo',
  'haloRadius',
  'wisps',
  'inner',
  'rim',
  'fresnel',
  'fillAlpha',
  'lineAlpha',
  'flow',
  'dissipate',
  'lineGlow',
  'lumLine',
  'eyeGlow',
  'opacity',
  'fineGrain',
  'camHalo',
  'lineWhite',
];
export const FP = [
  'thickness',
  'radius',
  'opacity',
  'glow',
  'diffusion',
  'speed',
  'pulse',
  'length',
  'organic',
  'sync',
  'intensity',
  'gap',
];

const VS = `#version 300 es
in vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }`;

const FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
out vec4 o;
uniform vec4 uPanel; uniform vec4 uView; uniform vec4 uCrop; uniform vec4 uCam;
uniform int uMode; uniform int uBg; uniform int uCamKind; uniform int uNaive; uniform int uAE; uniform int uCamLine;
uniform float uTime; uniform float uSeedF; uniform float uSeedB;
uniform sampler2DArray tF0; uniform sampler2DArray tB0; uniform sampler2DArray tFM; uniform sampler2DArray tBM;
uniform sampler2DArray tU; uniform sampler2DArray tAF; uniform sampler2DArray tAB; uniform sampler2DArray tCF;
uniform float uLCF;
uniform float uLF; uniform float uLB; uniform float uLU; uniform float uLA; uniform float uLAB;
uniform vec3 uColor; uniform vec3 uEye; uniform float uP[${P.length}];
uniform int uFrameMode; uniform vec3 uFrameColor; uniform float uF[${FP.length}];
uniform vec3 uXf; uniform vec4 uCamA; uniform int uDiag; uniform float uCamR;
uniform sampler2DArray tS; uniform float uLS; uniform float uSL;
uniform vec3 uPal[5]; uniform float uC[${CP.length}];
${P.map((n, i) => `#define ${n.toUpperCase()} uP[${i}]`).join('\n')}
${FP.map((n, i) => `#define F_${n.toUpperCase()} uF[${i}]`).join('\n')}
${CP.map((n, i) => `#define CH_${n.toUpperCase()} uC[${i}]`).join('\n')}
vec2 gSP; // the fragment in scene pixels (the webcam lives there); the dragon functions get the drawing's pixels

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
float luma(vec3 c){ return dot(c, vec3(.2126, .7152, .0722)); }

vec2 cuv(vec2 p){ return (p - uCrop.xy) / uCrop.zw; }
bool inside(vec2 uv){ return uv.x >= 0. && uv.y >= 0. && uv.x <= 1. && uv.y <= 1.; }
vec4 at(sampler2DArray t, float layer, vec2 p){ vec2 uv = cuv(p); return inside(uv) ? texture(t, vec3(uv, layer)) : vec4(0.); }
// A group map outside the crop: far from the drawing (no halo there; the placement can show beyond the crop).
vec4 atM(sampler2DArray t, float layer, vec2 p){ vec2 uv = cuv(p); return inside(uv) ? texture(t, vec3(uv, layer)) : vec4(0., 0., 1., 0.); }
// The whole-dragon map outside the crop: far from the dragon (no halo, no shade), never "inside".
vec4 atU(vec2 p){ vec2 uv = cuv(p); return inside(uv) ? texture(tU, vec3(uv, uLU)) : vec4(1., 0., 0., 0.); }

// --- Colours derived from the base colour (never stored) ---------------------------------------------------
vec3 lineCol(vec3 C){ vec3 dark = C * vec3(.69, .69, .74); vec3 light = mix(C, vec3(1.), .55);
  return mix(dark, light, smoothstep(.2, .07, luma(C))); }               // a very dark dragon keeps a readable line
vec3 shadeCol(vec3 C, float k){ vec3 d = C * (1. - .27 * k); return mix(d, d * vec3(.84, .9, 1.1), .7); } // cooler
vec3 lightCol(vec3 C, float k){ return mix(C, vec3(1., .985, .95), .45 * k); }                            // warmer
vec3 glowCol(vec3 C){ vec3 c = mix(C, vec3(1.), .25); return c / max(.35, max(c.r, max(c.g, c.b))) * .95; }

// --- Colour treatment (chroma.js): the palette in OKLab, laid along the body ----------------------------------
vec3 rgbOf(vec3 L){
  vec3 lms = mat3(1., 1., 1., .3963377774, -.1055613458, -.0894841775, .2158037573, -.0638541728, -1.2914855480) * L;
  vec3 c = mat3(4.0767416621, -1.2684380046, -.0041960863, -3.3077115913, 2.6097574011, -.7034186147, .2309699292, -.3413193965, 1.7076147010) * (lms * lms * lms);
  return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }
vec2 rot2(vec2 v, float a){ float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
// Along the body: 0 at the eye, 1 at the tail (geodesic distance through the drawing / the body's length).
float sAt(vec2 p){ return at(tS, uLS, p).r / max(1., uSL); }
float shapeK(float x){ float w = mix(.5, .03, CH_CONTRAST); return smoothstep(.5 - w, .5 + w, x); }
vec3 palette(float x){
  if (CH_STOPS < 1.5) return uPal[0];
  if (CH_STOPS < 2.5) return mix(uPal[0], uPal[1], shapeK(x));
  float m = CH_BALANCE;
  return x < m ? mix(uPal[0], uPal[1], shapeK(x / m)) : mix(uPal[1], uPal[2], shapeK((x - m) / (1. - m)));
}
// The flow's place along the body: it enters before the head and leaves after the tail (then loops or comes back).
float flowBand(float s){
  float w = max(.02, CH_FLOWWIDTH); float t = uTime * CH_FLOWSPEED * .2;
  float u = CH_FLOWDIR < .5 ? fract(t) : CH_FLOWDIR < 1.5 ? 1. - fract(t) : abs(fract(t * .5) * 2. - 1.);
  return exp(-pow((s - (-2. * w + u * (1. + 4. * w))) / w, 2.));
}
// Colour waves inside the body (C15–C22): a mask along the body. c = the wave's cosine, its share of the period
// (width) is above the threshold; softness widens the edge up to a plain cosine.
float waveMask(float ph){
  float c = .5 + .5 * cos(6.2831853 * ph);
  float th = .5 + .5 * cos(3.1415927 * clamp(CH_WAVEWIDTH, .05, .95));
  float sf = mix(.02, .5, CH_WAVESOFT);
  return smoothstep(th - sf, th + sf, c);
}
// What a wave carries (OKLab): the flow colour, colour 2 (3 for the deep sheet), colours 2 and 3 wave after wave, or
// the base's own hue turned a full lap every two waves (spectral).
vec3 waveTint(float ph, vec3 base, float alt){
  if (CH_WAVETINT < .5) return uPal[4];
  if (CH_WAVETINT < 1.5) return alt > .5 ? uPal[2] : uPal[1];
  if (CH_WAVETINT < 2.5) return mix(uPal[1], uPal[2], .5 + .5 * cos(3.1415927 * (ph + alt)));
  float C = max(length(base.yz), .08) * 1.15, hh = atan(base.z, base.y) + 6.2831853 * fract(ph * .5 + alt * .25);
  return vec3(base.x, C * cos(hh), C * sin(hh));
}
struct Ch { vec3 C; vec3 line; vec3 fc; float band; float wave; float glow; };
// din: distance to the edge (the inner lines count as edges); bl: the blurred silhouette (1 in the thick of the body,
// blind to the fine inner lines) — the waves' sheets and fronts use bl so they never echo the drawing's lines.
Ch chroma(vec2 p, float din, float bl){
  Ch h; h.band = 0.; h.wave = 0.; h.glow = 1.; h.line = rgbOf(uPal[3]); h.fc = vec3(1.);
  float s = sAt(p);
  if (CH_DEBUG > .5) { // the coordinate itself: one hue from the eye (0) to the tail (1), a line every 10 %
    float b = fract(s * 10.);
    h.C = (.5 + .5 * cos(6.2831853 * (min(s, 1.) * .8 + vec3(0., .33, .67)))) * (s > 1. ? .35 : 1.)
      * (.45 + .55 * smoothstep(0., .1, b) * smoothstep(1., .9, b));
    return h; }
  float x = 0.;
  if (CH_LAYOUT > 1.5) x = s;
  else if (CH_LAYOUT > .5) { float an = radians(CH_ANGLE); vec2 dir = vec2(cos(an), sin(an));
    x = .5 + dot(p - uCrop.xy - uCrop.zw * .5, dir) / (abs(dir.x) * uCrop.z + abs(dir.y) * uCrop.w); }
  if (CH_SCROLL > 0. && CH_LAYOUT > .5) { float t = uTime * CH_SCROLL * .3;
    x -= CH_SCROLLDIR < .5 ? t : CH_SCROLLDIR < 1.5 ? -t : .6 * sin(t * 2.);
    x = 1. - abs(fract(x * .5) * 2. - 1.); } // mirrored (c1 … c3 … c1): never a seam
  vec3 lab = palette(clamp(x, 0., 1.));
  float L = lab.x; vec2 ab = lab.yz;
  if (CH_VOLUME > 0.) { float v = smoothstep(2., 26., din);
    L += CH_VOLUME * (.08 * v - .07 * (1. - v)); ab *= 1. + CH_VOLUME * (.5 * (1. - v) - .35 * v); }
  if (CH_ORGANIC > 0.) { float n = fbm(vec2(s * 7., din * .03) * CH_ORGSCALE + vec2(.05, -.03) * uTime * CH_ORGSPEED * 3.) - .5;
    ab = rot2(ab, n * 2.4 * CH_ORGANIC); L += n * .1 * CH_ORGANIC; }
  if (CH_WAVE > 0.) { // colour waves sliding along the body: a moving mask that blends one colour into the other
    float t = uTime * CH_WAVESPEED * .35;
    float go = CH_WAVEDIR < .5 ? t : CH_WAVEDIR < 1.5 ? -t : .8 * max(1., CH_WAVECOUNT) * sin(t * 3.);
    // The wave front bends with the body's width and drifts slowly (never a straight cut across the body).
    float warp = CH_WAVEWARP * 1.4 * (fbm(vec2(s * 2.5, bl * 1.6) + vec2(uTime * .03, 0.)) - .5);
    vec3 base = vec3(L, ab);
    float ph = s * CH_WAVECOUNT - go + warp, m = waveMask(ph);
    vec3 lab2 = mix(base, waveTint(ph, base, 0.), m * CH_WAVE);
    if (CH_WAVELAYERS > 0.) { // a deeper sheet in the body's core: slower, wider, darker and more saturated
      float core = smoothstep(.45, .95, bl) * CH_WAVELAYERS;
      float ph2 = s * CH_WAVECOUNT * .65 - go * .55 + warp * 1.5 + .5, m2 = waveMask(ph2);
      vec3 deep = vec3(base.x - .05, base.yz * 1.15);
      lab2 = mix(lab2, mix(deep, waveTint(ph2, deep, 1.), m2 * CH_WAVE), core);
      m = mix(m, m2, core); }
    L = lab2.x; ab = lab2.yz;
    // Inner contrast: luminous crests, darker and more saturated troughs.
    float k = CH_WAVECONTRAST * CH_WAVE;
    L += k * (.09 * m - .13 * (1. - m)); ab *= 1. + k * .6 * (1. - m); }
  if (CH_IRID > 0.) { float rim = 1. - smoothstep(1., 18., din);
    float ph = (din * .08 + s * 4.) * CH_IRIDSCALE + uTime * .15 * CH_IRIDSPEED;
    float w = CH_IRID * (.3 + .7 * rim);
    ab = rot2(ab, w * 2.6 * sin(6.2831853 * ph)) + w * rim * .09 * vec2(cos(6.2831853 * ph), sin(6.2831853 * ph));
    L += .05 * w * rim; }
  if (CH_RIPPLE > 0.) { h.wave = sin(6.2831853 * (s * CH_RIPPLECOUNT - uTime * CH_RIPPLESPEED * .4) + din * .04);
    L += CH_RIPPLE * .07 * h.wave; h.glow *= 1. + CH_RIPPLE * .4 * h.wave; }
  if (CH_PULSE > 0.) { float pu = sin(6.2831853 * uTime * CH_PULSESPEED / 4.);
    L += CH_PULSE * .035 * pu; h.glow *= 1. + CH_PULSE * .45 * pu; }
  // Deeper, richer inside: light colours come down a little, every colour gains chroma; then the saturation dose.
  if (CH_DEPTH > 0.) { L -= CH_DEPTH * .12 * smoothstep(.5, .9, L); ab *= 1. + .35 * CH_DEPTH; }
  ab *= CH_SAT;
  h.C = rgbOf(vec3(L, ab));
  if (CH_FLOW > 0.) { h.band = CH_FLOW * flowBand(s);
    h.fc = CH_FLOWLIGHT > .5 ? vec3(1.) : rgbOf(uPal[4]);
    h.C = mix(h.C, mix(h.fc, vec3(1.), .25), h.band * .8); h.glow *= 1. + h.band * 1.2; }
  return h;
}

// pm / cover: the opaque flattening (premultiplied by coverage); tau: the opacity of the material on top (fill, eye,
// line); epm / ea: light behind the drawing (halo, line glow, eye glow), premultiplied.
struct G { vec3 pm; float cover; float tau; vec3 epm; float ea; };

// One source's half of the dragon: fill, eye, line at full opacity (one flattened drawing), its share of the halo.
float haloOf(float d){ return HALO * exp(-d / max(2., HALORADIUS)); }
// 1 inside the webcam rectangle (soft over 1.5 px), 0 outside.
float inCam(vec2 p){ vec2 q = min(p - uCam.xy, uCam.xy + uCam.zw - p); return smoothstep(-.75, .75, min(q.x, q.y)); }
// The halo each source draws (prep.js halos): over the webcam the head and tail ignore the hidden body.
vec2 halos(vec2 p){
  if (HALO <= 0.) return vec2(0.);
  float cf = at(tF0, uLF, p).a, cb = at(tB0, uLB, p).a;
  float hf = haloOf(atM(tFM, uLF, p).b * 64.), hb = haloOf(atM(tBM, uLB, p).b * 64.);
  float cam = inCam(gSP);
  float front = hf * (1. - cf) * (cam + (1. - cam) * (1. - cb));
  float back = max(0., max(hf, hb) * (1. - cf) * (1. - cb) - front) / max(1e-4, 1. - front);
  float k = mix(1., CAMHALO, cam) * mix(1., .35 + 1.3 * fbm(p * .018 + vec2(0., -uTime * .07)), WISPS);
  return clamp(vec2(front, back) * k, 0., 1.);
}

G group(sampler2DArray t0, sampler2DArray tm, float layer, float seed, vec2 p, bool front, float halo){
  G g; g.pm = vec3(0.); g.tau = 1.; g.epm = vec3(0.); g.ea = 0.;
  vec4 t = at(t0, layer, p);
  vec4 u = atU(p);
  g.cover = t.a;
  float sd = u.r * 128. - 32.; // signed distance to the whole dragon (prep.js sdByte)
  float dout = max(sd, 0.), din = max(-sd, 0.);
  if (t.a <= 0.002 && halo <= 0.002 && LINEGLOW <= 0.) return g;
  vec4 m = at(tm, layer, p);
  // Over the webcam only the head and the tail are seen: their edges are their own (the body hidden behind the webcam
  // must not move the chin's light, rim or shade each time its drawing changes).
  float camW = front ? inCam(gSP) : 0.;
  din = mix(din, m.g * 32., camW);
  Ch h = chroma(p, din, mix(u.b, m.r, camW));
  vec3 C = h.C;
  // Line: optional boil (on the line only, changes with the drawing), thickness variation, pencil grain, paper.
  float L = t.r;
  if (BOIL > 0.) { vec2 off = (vec2(vnoise(p * .045 + seed * 13.1), vnoise(p * .045 + seed * 7.7 + 3.1)) - .5) * 2.4 * BOIL;
    L = at(t0, layer, p + off).r; }
  if (LINEVAR > 0.) { float thr = mix(.5, .22 + .5 * vnoise(p * .018 + 5.), LINEVAR); L = mix(L, smoothstep(thr - .2, thr + .2, L), LINEVAR); }
  if (PENCIL > 0.) { vec2 q = mat2(.8, .6, -.6, .8) * p; float pen = fbm(q * vec2(.9, .22));
    L *= mix(1., (.5 + .65 * pen) * (.82 + .18 * step(.25, hash(floor(p * .7)))), PENCIL); }
  float paper = .5 * fbm(vec2(p.x * .11, p.y * .028)) + .5 * fbm(vec2(p.x * .028, p.y * .11));
  if (PAPER > 0.) L *= 1. - PAPER * .3 * smoothstep(.55, .3, paper);
  float F = t.g, E = t.b;
  // Fill: cel bands from the blurred silhouette seen from the light, light, grain, paper.
  vec3 c = C;
  float ang = radians(LIGHTANGLE); vec2 ld = vec2(cos(ang), sin(ang));
  if (CEL1 > 0. || CEL2 > 0.) {
    float s1 = 1. - mix(atU(p - ld * CELOFFSET).b, at(tm, layer, p - ld * CELOFFSET).r, camW);
    float b1 = smoothstep(.5 - CELSOFT, .5 + CELSOFT, s1);
    c = mix(c, shadeCol(C, 1.), CEL1 * b1);
    float s2 = 1. - mix(atU(p - ld * CELOFFSET * 2.1).b, at(tm, layer, p - ld * CELOFFSET * 2.1).r, camW);
    c = mix(c, shadeCol(C, 1.9), CEL2 * b1 * smoothstep(.5 - CELSOFT, .5 + CELSOFT, s2));
  }
  if (HIGHLIGHT > 0.) { float s = 1. - mix(atU(p + ld * CELOFFSET * .55).b, at(tm, layer, p + ld * CELOFFSET * .55).r, camW);
    c = mix(c, lightCol(C, 1.), HIGHLIGHT * smoothstep(.5 - CELSOFT, .5 + CELSOFT, s) * smoothstep(1., 3.5, din)); }
  // Depth (chroma.js): the luminous core and rim stay a lighter tint of the colour instead of going white.
  float dw = 1. - .45 * CH_DEPTH;
  if (INNER > 0.) c = mix(c, mix(C, vec3(1.), .62 * dw), INNER * .85 * (1. - .25 * CH_DEPTH) * smoothstep(2., 28., din));
  if (RIM > 0.) c = mix(c, mix(C, vec3(1.), .72 * dw), RIM * (1. - smoothstep(1.2, 6., din)));
  if (GRAIN > 0.) { float g1 = fbm(p * .045), g2 = vnoise(p * .55 + 9.);
    c *= 1. + GRAIN * (.17 * (g1 - .5) - .11 * smoothstep(.6, .92, g2)); }
  if (FINEGRAIN > 0.) { float f1 = vnoise(p * .75 + 31.) - .5, f2 = vnoise(p * .33 + 57.) - .5;
    c *= 1. + FINEGRAIN * (.075 * f1 + .035 * f2); }
  if (POOL > 0.) c *= 1. - POOL * .24 * (1. - smoothstep(1., 7., din));
  if (PAPER > 0.) c *= 1. - PAPER * .15 * (1. - paper) - PAPER * .04 * hash(floor(p * .5));
  // Materials: fill opacity, opaque edges (fresnel), slow ectoplasm flow, dissipation.
  float fa = mix(FILLALPHA, 1., CH_DEPTH * .08); // still a ghost: the webcam stays visible through the body
  fa = mix(fa, 1., FRESNEL * (1. - smoothstep(1., 13., din)));
  if (FLOW > 0.) fa *= mix(1., .42 + .85 * fbm(p * .012 + vec2(uTime * .03, -uTime * .11)), FLOW);
  float diss = 1.;
  if (DISSIPATE > 0.) diss = 1. - DISSIPATE * (1. - smoothstep(0., 12., din)) * smoothstep(.42, .78, fbm(p * .028 + vec2(uTime * .04, -uTime * .02)));
  fa = clamp(fa * diss, 0., 1.);
  float la = clamp(LINEALPHA * mix(1., diss, .6), 0., 1.);
  vec3 lc = mix(lineCol(C), mix(C, vec3(1.), .6), LUMLINE);
  lc = mix(lc, vec3(1.), LINEWHITE); // a white, luminous spirit line
  lc = mix(lc, h.line, CH_LINEMIX); // the treatment's own line colour
  lc = mix(lc, mix(h.fc, vec3(1.), .5), min(1., h.band * .7)) * (1. + CH_RIPPLE * .12 * h.wave); // the flow lights it
  // Uniform line (C15–C22): one colour for the line and every light around the drawing; the body's colours, waves and
  // flows never reach the contour.
  bool lock = CH_LINELOCK > .5;
  if (lock) lc = h.line;
  vec3 eye = uEye; // the eyes' own colour (never recoloured)
  // Opaque flattening (coverage): fill, then eye, then line. The opacity of each material goes to tau, applied once.
  float wl = L, we = E * (1. - L), wf = F * (1. - E) * (1. - L);
  float S = wl + we + wf;
  g.pm = lc * wl + eye * we + c * wf;
  g.cover = S;
  g.tau = S > 1e-4 ? (wl * la + we + wf * fa) / S : 1.;
  // Light behind the drawing: line glow, eye glow, halo (outside the silhouette only).
  float e = 0.;
  if (LINEGLOW > 0.) e += LINEGLOW * m.a * .8;
  if (EYEGLOW > 0.) { // the eyes can be on either side of the webcam (their own depth)
    float s = 0.; for (int i = 0; i < 8; i++) { float an = float(i) * .785; s += at(t0, layer, p + vec2(cos(an), sin(an)) * 5.).b; }
    e += EYEGLOW * s / 8. * .9; }
  e = clamp((e + halo) * (lock ? 1. : h.glow), 0., 1.);
  g.epm = (lock ? h.line : glowCol(C)) * e; g.ea = e;
  return g;
}

// Naive transparency: every layer at the opacity on its own (what stacking transparent PNGs does).
G naive(sampler2DArray t0, float layer, vec2 p, float alpha, out float a){
  G g; vec4 t = at(t0, layer, p); g.cover = t.a; g.tau = 1.; g.epm = vec3(0.); g.ea = 0.;
  vec3 C = uColor;
  float af = t.g * alpha, ae = t.b * alpha, al = t.r * alpha;
  vec3 pm = C * af; a = af;
  pm = uEye * ae + pm * (1. - ae); a = ae + a * (1. - ae);
  pm = lineCol(C) * al + pm * (1. - al); a = al + a * (1. - al);
  g.pm = pm; return g;
}

// --- Webcam frame ----------------------------------------------------------------------------------------------
float inRect(vec2 p, vec4 r){ vec2 q = min(p - r.xy, r.xy + r.zw - p); return step(0., min(q.x, q.y)); }
float stroke(float d, float th, float px){ return 1. - smoothstep(th * .5 - px * .5, th * .5 + px * .5, abs(d)); }
float sdRR(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
// Arc-length position (0…1, clockwise from the top-left) of the nearest point of the rounded rectangle.
float perim(vec2 p, vec2 b, float r){
  float sx = 2. * (b.x - r), sy = 2. * (b.y - r), q = 1.5707963 * r, T = 2. * sx + 2. * sy + 4. * q;
  vec2 c = b - r; vec2 d = abs(p) - c; float s;
  if (d.x > 0. && d.y > 0.) {
    if (p.x > 0. && p.y < 0.) s = sx + (atan(p.y + c.y, p.x - c.x) + 1.5707963) * r;
    else if (p.x > 0.) s = sx + q + sy + atan(p.y - c.y, p.x - c.x) * r;
    else if (p.y > 0.) s = 2. * sx + 2. * q + sy + (atan(p.y - c.y, p.x + c.x) - 1.5707963) * r;
    else s = 2. * sx + 2. * sy + 3. * q + (atan(p.y + c.y, p.x + c.x) + 3.1415927) * r;
  } else if (d.x > d.y) s = p.x > 0. ? sx + q + (p.y + c.y) : 2. * sx + sy + 3. * q + (c.y - p.y);
  else s = p.y < 0. ? p.x + c.x : sx + 2. * q + sy + (c.x - p.x);
  return fract(s / T);
}
// The frames drawn in the engine (8 to 15): thin, rounded 16:9, light kept under control. q: from the webcam's
// centre; d: signed distance to its edge (outside > 0).
vec4 frame2(vec2 q, vec2 half_, float R, float d, float spread, float px){
  vec3 col = F_SYNC > .5 ? glowCol(uColor) : uFrameColor;
  float T = F_THICKNESS, G = F_GAP, ad = abs(d);
  float outer = exp(-max(d, 0.) / spread) * step(0., d);
  float soft = F_GLOW * exp(-ad / spread) * (d > 0. ? 1. : .4);
  vec3 c = col; float a = 0., shade = 0.;
  if (uFrameMode == 8) { // two thin lines
    a = stroke(d - G * .5, T, px) + .6 * stroke(d + G * .5, T * .7, px) + F_GLOW * exp(-abs(d - G * .5) / spread) * (d > G * .5 ? .8 : .25); }
  else if (uFrameMode == 9) { // glass: a tinted band outside the webcam, two bevels, light from the top left
    float W = max(3., G);
    float band = smoothstep(-px, px, d) * (1. - smoothstep(W - px, W + px, d));
    float spec = smoothstep(.4, 1., dot(normalize(-q / half_ + 1e-4), vec2(.7071)));
    a = band * (.08 + .12 * (.5 - .5 * q.y / half_.y)) + stroke(d - W, T * .6, px) * (.45 + .55 * spec) + stroke(d, T * .5, px) * .55 + F_GLOW * .4 * outer * (1. - band);
    c = mix(col, vec3(1.), .45); }
  else if (uFrameMode == 10) { // corner brackets, a hairline between them
    float Lc = R + F_LENGTH * min(half_.x, half_.y) * 1.2;
    float k = smoothstep(half_.x - Lc - 2., half_.x - Lc + 2., abs(q.x)) * smoothstep(half_.y - Lc - 2., half_.y - Lc + 2., abs(q.y));
    // The glow tapers off along each bracket (a hard-edged glow reads as a dark box beside it).
    float kg = smoothstep(half_.x - Lc * 1.3, half_.x - Lc * .2, abs(q.x)) * smoothstep(half_.y - Lc * 1.3, half_.y - Lc * .2, abs(q.y));
    a = stroke(d, T * 1.7, px) * k + stroke(d, max(.7, T * .45), px) * .3 * (1. - k) + stroke(d + G, T * .55, px) * .5 * k + F_GLOW * outer * (.2 + .8 * kg); }
  else if (uFrameMode == 11) { // the dragon's palette around the edge, turning very slowly
    float u = fract(perim(q, half_, R) + uTime * F_SPEED * .02);
    if (F_SYNC > .5) {
      float x = u * 3.;
      vec3 lab = CH_STOPS < 1.5 ? mix(uPal[0], uPal[0] + vec3(.12, 0., 0.), .5 + .5 * sin(6.2831853 * u))
        : CH_STOPS < 2.5 ? mix(uPal[0], uPal[1], .5 - .5 * cos(6.2831853 * u))
        : x < 1. ? mix(uPal[0], uPal[1], x) : x < 2. ? mix(uPal[1], uPal[2], x - 1.) : mix(uPal[2], uPal[0], x - 2.);
      c = glowCol(rgbOf(lab)); }
    else c = mix(col, mix(col, vec3(1.), .55), .5 + .5 * sin(6.2831853 * u));
    a = stroke(d, T, px) * .95 + soft; }
  else if (uFrameMode == 12) { // a glint sweeps across now and then
    vec2 dir = normalize(vec2(1., -.55));
    float span = abs(half_.x * dir.x) + abs(half_.y * dir.y) + 60.;
    float cyc = fract(uTime * F_SPEED * .09);
    float g = exp(-pow((dot(q, dir) - mix(-span, span, smoothstep(0., .45, cyc))) / (20. + 140. * F_LENGTH), 2.)) * step(cyc, .47);
    c = mix(col, vec3(1.), .7 * g);
    a = (stroke(d, T, px) * .95 + soft) * (.55 + 1.25 * g); }
  else if (uFrameMode == 13) { // the line thickens and thins slowly along the edge
    float k = .5 + .5 * sin(6.2831853 * (perim(q, half_, R) * 4. + uTime * F_SPEED * .03));
    a = stroke(d, T * mix(1., .35 + 1.3 * k, F_ORGANIC), px) + soft * (.6 + .4 * k); }
  else if (uFrameMode == 14) { // two lights turning in opposite directions
    float u = perim(q, half_, R), h1 = fract(uTime * F_SPEED * .05), h2 = fract(.5 - uTime * F_SPEED * .05);
    float L = max(.02, F_LENGTH * .5);
    float w = max(exp(-pow((fract(u - h1 + .5) - .5) / L, 2.) * 2.2), exp(-pow((fract(u - h2 + .5) - .5) / L, 2.) * 2.2));
    c = mix(col, vec3(1.), .5 * w);
    a = (stroke(d, T, px) + soft) * (.28 + 1.1 * w); }
  else { // 15: light line and a soft inner shade on the webcam's edge: readable on any game
    a = stroke(d, T, px) * .95 + F_GLOW * .8 * outer;
    shade = d < 0. ? exp(d / max(2., G)) * .5 : 0.; }
  a = clamp(a, 0., 1.) * F_INTENSITY * F_OPACITY;
  return vec4(c * a, clamp(a * .85 + shade * (1. - min(a, 1.)) * F_OPACITY, 0., 1.));
}
vec4 webcamFrame(vec2 p, float px){
  if (uFrameMode == 0) return vec4(0.);
  if (uFrameMode == 7) { // his After Effects frame: r the neon, g / b its halo near and wide (lab.js)
    vec4 t = at(tCF, uLCF, p);
    float h = mix(t.g, t.b, clamp((F_DIFFUSION - 1.) / 39., 0., 1.)) * F_GLOW;
    vec3 col = F_SYNC > .5 ? glowCol(uColor) : uFrameColor;
    float I = F_INTENSITY;
    vec3 c = mix(col, vec3(1.), .6 * t.r * clamp(I - 1., 0., 1.)); // pushed past 1, the core turns white-hot
    float a = clamp(t.r * min(I, 1.) + h * I, 0., 1.) * F_OPACITY;
    return vec4(c * a, a * .85); }
  vec2 half_ = uCam.zw * .5; vec2 q = p - (uCam.xy + half_);
  float R = F_RADIUS;
  float d = sdRR(q, half_, R);
  if (uFrameMode == 6) d += (fbm(p * .02 + vec2(uTime * .07, -uTime * .05)) - .5) * 4. * F_ORGANIC;
  float ad = abs(d);
  float core = 1. - smoothstep(F_THICKNESS * .5 - px, F_THICKNESS * .5 + px, ad);
  float spread = max(.5, F_DIFFUSION);
  if (uFrameMode >= 8) return frame2(q, half_, R, d, spread, px);
  float glow = exp(-ad / spread) * (d > 0. ? 1. : .45);
  if (uFrameMode == 2) glow = .6 * exp(-ad / (spread * .5)) + .4 * exp(-ad / (spread * 2.5)) * (d > 0. ? 1. : .35);
  float I = 1.;
  float u = 0.;
  if (uFrameMode == 3) I = 1. - F_PULSE * .55 * (.5 + .5 * cos(6.2831853 * uTime * F_SPEED / 6.));
  if (uFrameMode == 4 || uFrameMode == 5 || uFrameMode == 6) u = perim(q, half_, R);
  if (uFrameMode == 4) { float head = fract(uTime * F_SPEED * .07); float du = fract(u - head + .5) - .5;
    float w = exp(-pow(du / max(.02, F_LENGTH * .5), 2.) * 2.2); I = .3 + 1.15 * w; }
  if (uFrameMode == 5) I = .4 + .8 * (.5 + .5 * sin(6.2831853 * (u * 3. + uTime * F_SPEED * .05))) * (.55 + .45 * sin(6.2831853 * (u * 5. - uTime * F_SPEED * .035) + 1.3));
  if (uFrameMode == 6) { I = .55 + .7 * fbm(vec2(u * 14., uTime * .15 * F_SPEED));
    glow += .5 * F_ORGANIC * exp(-max(d, 0.) / (spread * 2.6)) * fbm(p * .025 + vec2(0., -uTime * .18)); }
  vec3 col = F_SYNC > .5 ? glowCol(uColor) : uFrameColor;
  vec3 hot = uFrameMode == 2 ? mix(col, vec3(1.), .75 * core) : col;
  float a = clamp(core * .9 + glow * F_GLOW, 0., 1.) * I * F_INTENSITY * F_OPACITY;
  return vec4(hot * a, a * .85);
}

// --- Test backgrounds and the stand-in webcam -----------------------------------------------------------------
vec3 background(vec2 p){
  if (uBg == 1) return vec3(.925, .91, .885);
  if (uBg == 2) { float c = mod(floor(p.x / 24.) + floor(p.y / 24.), 2.); return mix(vec3(.18), vec3(.27), c); }
  if (uBg == 3) { // a busy, colourful "game"
    vec3 sky = mix(vec3(.38, .62, .95), vec3(.95, .78, .55), smoothstep(100., 700., p.y));
    float hills = 640. + 70. * sin(p.x * .006) + 35. * sin(p.x * .021 + 1.);
    vec3 c = p.y > hills ? mix(vec3(.18, .5, .22), vec3(.1, .3, .14), smoothstep(hills, 1080., p.y)) : sky;
    c = mix(c, vec3(.95, .35, .2), smoothstep(30., 0., length(p - vec2(1650., 220.))));
    c *= .85 + .3 * vnoise(p * .03);
    if (mod(floor(p.x / 90.) + floor(p.y / 140.), 7.) == 0. && p.y < hills) c = mix(c, vec3(1., .9, .3), .55);
    return c; }
  if (uBg == 4) { float s = step(.5, fract((p.x + p.y) / 36.)); return mix(vec3(.85, .15, .2), vec3(.1, .55, .95), s); }
  vec2 v = (p - vec2(960., 540.)) / 1100.; return vec3(.085, .09, .11) * (1. - .35 * dot(v, v));
}
vec3 webcam(vec2 p){
  vec2 q = (p - uCam.xy) / uCam.zw;
  if (uCamKind == 1) { float s = step(.5, fract(q.x * 14.)); return mix(vec3(.92), vec3(.06), s); }
  vec3 c = mix(vec3(.30, .33, .38), vec3(.20, .17, .16), q.y);
  c = mix(c, vec3(.42, .37, .30), smoothstep(.35, .0, length((q - vec2(.8, .25)) * vec2(1., 1.7))) * .6);
  float head = smoothstep(.14, .125, length((q - vec2(.5, .42)) * vec2(1.6, 1.)));
  float body = smoothstep(.36, .34, length((q - vec2(.5, 1.05)) * vec2(1., 1.25)));
  c = mix(c, vec3(.55, .43, .37), head); c = mix(c, vec3(.16, .2, .3), body);
  return c * (.94 + .1 * vnoise(p * .2));
}

void main(){
  vec2 l = (gl_FragCoord.xy - uPanel.xy) / uPanel.zw; l.y = 1. - l.y;
  vec2 sp = uView.xy + l * uView.zw; // scene pixels
  gSP = sp;
  vec2 p = (sp - uXf.xy) / uXf.z; // the drawing's own pixels (one placement for every layer)
  float px = uView.z / uPanel.z;
  float alpha = OPACITY;
  if (uMode == 0) { vec3 c = background(sp);
    // Diagnosis views (a depth alone, no webcam): the webcam's rectangle as a thin grey outline.
    if (uCamLine == 1) { vec2 q = min(sp - uCam.xy, uCam.xy + uCam.zw - sp);
      c = mix(c, vec3(.6), 1. - smoothstep(px * .6, px * 1.6, abs(min(q.x, q.y)))); }
    o = vec4(c, 1.); return; }
  if (uMode == 2) { // the webcam, its corners rounded like the frame's
    float d = sdRR(sp - uCam.xy - uCam.zw * .5, uCam.zw * .5, min(uCamR, .5 * min(uCam.z, uCam.w)));
    float m = 1. - smoothstep(-px * .5, px * .5, d);
    if (m <= 0.) discard;
    if (uDiag == 1 && inRect(sp, uCamA) < .5) m *= .4; // coherence view: see what this webcam hides
    o = vec4(webcam(sp) * m, m); return; }
  if (uAE == 1) { vec4 c = uMode == 1 ? at(tAB, uLAB, p) : at(tAF, uLA, p); o = vec4(c.rgb * c.a, c.a); return; }
  if (uMode == 1) {
    if (uNaive == 1) { float a; G b = naive(tB0, uLB, p, alpha, a); if (a <= 0.) discard; o = vec4(b.pm, a); return; }
    vec2 hs = halos(p);
    G b = group(tB0, tBM, uLB, uSeedB, p, false, hs.y);
    if (b.cover <= 0. && b.ea <= 0.) discard;
    G f = group(tF0, tFM, uLF, uSeedF, p, true, hs.x);
    float tf = alpha * f.tau, tb = alpha * b.tau;
    // Exact single-object transparency across the two sources (prep.js backFactor).
    float den = 1. - tf * f.cover;
    float k = den < 1e-4 ? 0. : tb * (1. - f.cover) / den;
    vec3 pm = b.pm * k; float a = b.cover * k;
    float hide = 1. - f.cover; // the head and the tail hide the body's halo too
    pm += (1. - a) * b.epm * hide; a += (1. - a) * b.ea * hide;
    o = vec4(pm, a);
    if (uDiag == 1 && a > 0.) { float A = inRect(sp, uCamA), N = inCam(sp);
      if (A > .5 && N < .5) o.rgb = mix(o.rgb, vec3(1., .15, .1) * a, .75); // drawn hidden, now seen (red)
      else if (N > .5 && A < .5) o.rgb = mix(o.rgb, vec3(1., .6, .1) * a, .75); } // drawn seen, now hidden (orange)
    return;
  }
  vec4 frame = webcamFrame(sp, px);
  vec3 pm; float a;
  if (uNaive == 1) { G f = naive(tF0, uLF, p, alpha, a); pm = f.pm; }
  else { G f = group(tF0, tFM, uLF, uSeedF, p, true, halos(p).x);
    float tf = alpha * f.tau;
    pm = f.pm * tf; a = f.cover * tf;
    pm += (1. - a) * f.epm; a += (1. - a) * f.ea; }
  pm += (1. - a) * frame.rgb; a += (1. - a) * frame.a;
  if (uDiag == 1) { // the webcam the animation was drawn for, dashed
    vec2 q = min(sp - uCamA.xy, uCamA.xy + uCamA.zw - sp);
    float la = (1. - smoothstep(px * .6, px * 1.8, abs(min(q.x, q.y)))) * step(.5, fract((sp.x + sp.y) / 18.));
    pm = mix(pm, vec3(1., .85, .2), la); a = max(a, la); }
  if (a <= 0.) discard;
  o = vec4(pm, a);
}`;

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', {
    premultipliedAlpha: true,
    antialias: false,
    alpha: false,
  });
  if (!gl) throw new Error('WebGL2 indisponible');
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    gl.STATIC_DRAW,
  );
  const loc = gl.getAttribLocation(prog, 'a');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = {};
  const u = (n) => (U[n] ??= gl.getUniformLocation(prog, n));
  const units = ['tF0', 'tB0', 'tFM', 'tBM', 'tU', 'tAF', 'tAB', 'tCF', 'tS'];
  units.forEach((n, i) => gl.uniform1i(u(n), i));
  const textures = {};
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  /** A texture array from RGBA8 layers (all the same size). */
  function array(name, layers, w, h) {
    const unit = units.indexOf(name);
    gl.activeTexture(gl.TEXTURE0 + unit);
    if (textures[name]) gl.deleteTexture(textures[name]);
    const t = gl.createTexture();
    textures[name] = t;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    const n = Math.max(1, layers.length);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, w, h, n);
    layers.forEach((data, i) =>
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY,
        0,
        0,
        0,
        i,
        w,
        h,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        data,
      ),
    );
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  /** A float texture array (one channel, half floats, filtered): the coordinate along the body. */
  function array16(name, layers, w, h) {
    const unit = units.indexOf(name);
    gl.activeTexture(gl.TEXTURE0 + unit);
    if (textures[name]) gl.deleteTexture(textures[name]);
    const t = gl.createTexture();
    textures[name] = t;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(
      gl.TEXTURE_2D_ARRAY,
      1,
      gl.R16F,
      w,
      h,
      Math.max(1, layers.length),
    );
    layers.forEach((data, i) =>
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY,
        0,
        0,
        0,
        i,
        w,
        h,
        1,
        gl.RED,
        gl.FLOAT,
        data,
      ),
    );
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  /**
   * Draws one panel. `rect` in canvas pixels (top-left origin); `s` the scene state: view, crop, cam, layers, colour,
   * params, frame settings, background, modes.
   */
  function panel(rect, s) {
    const H = canvas.height;
    const y = H - rect.y - rect.h;
    gl.viewport(rect.x, y, rect.w, rect.h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(rect.x, y, rect.w, rect.h);
    gl.uniform4f(u('uPanel'), rect.x, y, rect.w, rect.h);
    gl.uniform4f(u('uView'), ...s.view);
    gl.uniform4f(u('uCrop'), ...s.crop);
    gl.uniform4f(u('uCam'), ...s.cam);
    gl.uniform1i(u('uBg'), s.bg);
    gl.uniform1i(u('uCamKind'), s.camKind);
    gl.uniform1i(u('uCamLine'), s.camLine ? 1 : 0);
    gl.uniform1i(u('uNaive'), s.naive ? 1 : 0);
    gl.uniform1i(u('uAE'), s.ae ? 1 : 0);
    gl.uniform1f(u('uTime'), s.time);
    gl.uniform1f(u('uSeedF'), s.seedF);
    gl.uniform1f(u('uSeedB'), s.seedB);
    gl.uniform1f(u('uLF'), s.layers.front);
    gl.uniform1f(u('uLB'), s.layers.back);
    gl.uniform1f(u('uLU'), s.layers.union);
    gl.uniform1f(u('uLA'), s.layers.aeFront);
    gl.uniform1f(u('uLAB'), s.layers.aeBack);
    gl.uniform1f(u('uLCF'), s.layers.cadre ?? 0);
    gl.uniform3f(u('uColor'), ...s.color);
    gl.uniform3f(u('uEye'), ...s.eye);
    gl.uniform1fv(
      u('uP'),
      P.map((k) => s.params[k] ?? 0),
    );
    gl.uniform3f(u('uXf'), ...(s.xf ?? [0, 0, 1]));
    gl.uniform4f(u('uCamA'), ...(s.camA ?? s.cam));
    gl.uniform1i(u('uDiag'), s.diag ? 1 : 0);
    gl.uniform1f(u('uCamR'), s.frame?.mode ? (s.frame.radius ?? 0) : 0);
    gl.uniform1f(u('uLS'), s.layers.s ?? 0);
    gl.uniform1f(u('uSL'), s.bodyLength ?? 1);
    gl.uniform3fv(u('uPal'), s.chroma?.lab ?? new Float32Array(15));
    gl.uniform1fv(u('uC'), s.chroma?.c ?? new Float32Array(CP.length));
    gl.uniform1i(u('uFrameMode'), s.frame?.mode ?? 0);
    gl.uniform3f(u('uFrameColor'), ...(s.frame?.color ?? [1, 1, 1]));
    gl.uniform1fv(
      u('uF'),
      FP.map((k) => s.frame?.[k] ?? 0),
    );
    gl.disable(gl.BLEND);
    gl.uniform1i(u('uMode'), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const mode of s.cam[2] > 0 && s.showCam ? [1, 2, 3] : [1, 3]) {
      gl.uniform1i(u('uMode'), mode);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.disable(gl.SCISSOR_TEST);
  }
  // WebGL drawn by the processor (WARP, SwiftShader…): the lab says so — its cost is then not the real one.
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = String(
    gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
  );
  const software = /WARP|SwiftShader|llvmpipe|Basic Render/i.test(renderer);
  return { gl, array, array16, panel, renderer, software };
}
