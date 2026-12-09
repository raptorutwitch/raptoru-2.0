// Dragon Overlay — the OBS pages' WebGL2 renderer (docs/DRAGON_OVERLAY.md § 10). The Lab's engine (dragon-lab/gl.js)
// reduced to the retained art direction: render F1 (white luminous line, ghost fill, light texture, subtle halo), the
// inside-the-body treatment C22 brought to TWO colours (soft gradient along the body, colour waves sliding along it),
// a shade on the upper edges in a darker tint of the local colour, the eyes in their own colour, and the webcam frame
// « néon fin diffus » + « dégradé tournant » of the two colours. Everything is derived at draw time from the baked
// masks and maps (dragon-lab/bake.js): one draw per source per frame, over the drawing's own box only.

/** The retained doses (Lab: look F1 with the shade moved to the top, chroma C22 with two colours). */
export const DA = {
  opacity: 0.95,
  camHalo: 0.5,
  celOffset: 17,
  celSoft: 0.3,
  cel1: 0.54,
  cel2: 0.12,
  fillAlpha: 0.74,
  fresnel: 0.35,
  inner: 0.87,
  rim: 0.35,
  lineVar: 0.4,
  pencil: 0.4,
  lineGlow: 0.6,
  fineGrain: 0.22,
  halo: 0.42,
  haloRadius: 11,
  eyeGlow: 0.5,
  // C22
  attach: 0.25,
  contrast: 0.1,
  volume: 0.3,
  wave: 0.85,
  waveCount: 1.3,
  waveWidth: 0.55,
  waveSoft: 1,
  waveSpeed: 0.45,
  waveWarp: 0.5,
  waveLayers: 0.55,
  waveContrast: 0.4,
  depth: 0.75,
  sat: 1.3,
  // Frame: K02 « Néon fin diffus » light, K11 « Dégradé tournant » colours.
  frameRadius: 12,
  frameDiffusion: 9,
  frameGlow: 0.6,
  frameSpeed: 0.6,
};

const f = (v) => (Number.isInteger(v) ? `${v}.` : `${v}`);
const defs = Object.entries(DA)
  .map(
    ([k, v]) =>
      `#define ${k.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()} ${f(v)}`,
  )
  .join('\n');

const VS = `#version 300 es
in vec2 a; uniform vec4 uQuad; uniform vec2 uScene;
void main(){ vec2 s = uQuad.xy + a * uQuad.zw; vec2 c = s / uScene * 2. - 1.; gl_Position = vec4(c.x, -c.y, 0., 1.); }`;

const FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
out vec4 o;
${defs}
#define TAU 6.2831853
#define PI 3.1415927
uniform int uMode; // 0 back pass (body), 1 front pass (+ webcam frame), 2 the stand-in webcam (Studio's preview)
uniform float uMask; // 1: the back pass is hidden where the webcam is (the one OBS source, above the webcam)
uniform vec2 uScene; uniform vec2 uCanvas;
uniform vec3 uXf; uniform vec4 uCam;
uniform float uTime; uniform float uITime;
uniform sampler2D tFB; uniform sampler2D tFM; uniform sampler2D tBB; uniform sampler2D tBM;
uniform sampler2D tFE; uniform sampler2D tBE; uniform sampler2DArray tUN;
uniform float uFOn; uniform float uFMOn; uniform vec4 uFBox; uniform vec2 uFAt; uniform vec2 uFPg;
uniform float uBOn; uniform float uBMOn; uniform vec4 uBBox; uniform vec2 uBAt; uniform vec2 uBPg;
uniform float uFEOn; uniform vec4 uFEBox; uniform vec2 uFEAt; uniform vec2 uFEPg;
uniform float uBEOn; uniform vec4 uBEBox; uniform vec2 uBEAt; uniform vec2 uBEPg;
uniform vec4 uCrop; uniform float uUL; uniform float uLen; uniform float uSL;
uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uLine; uniform vec3 uEye;
uniform vec3 uF1; uniform vec3 uF2; // the webcam frame's own two colours (OKLab)
uniform float uFrOn; uniform float uFrT; uniform float uFrI; uniform float uFrS;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
vec3 rgbOf(vec3 L){
  vec3 lms = mat3(1., 1., 1., .3963377774, -.1055613458, -.0894841775, .2158037573, -.0638541728, -1.2914855480) * L;
  vec3 c = mat3(4.0767416621, -1.2684380046, -.0041960863, -3.3077115913, 2.6097574011, -.7034186147, .2309699292, -.3413193965, 1.7076147010) * (lms * lms * lms);
  return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }

// --- Baked data: a drawing's box in its atlas page (outside: nothing; maps outside: far from the drawing) -----------
vec4 tex(sampler2D t, float on, vec4 box, vec2 at, vec2 pg, float s, vec2 p, vec4 none){
  vec2 q = p - box.xy;
  if (on < .5 || q.x < 0. || q.y < 0. || q.x > box.z || q.y > box.w) return none;
  return texture(t, (at + q) * s / pg); }
vec4 fB(vec2 p){ return tex(tFB, uFOn, uFBox, uFAt, uFPg, 1., p, vec4(0.)); }
vec4 bB(vec2 p){ return tex(tBB, uBOn, uBBox, uBAt, uBPg, 1., p, vec4(0.)); }
vec4 fM(vec2 p){ return tex(tFM, uFMOn, uFBox, uFAt, uFPg * .5, .5, p, vec4(0., 0., 1., 0.)); }
vec4 bM(vec2 p){ return tex(tBM, uBMOn, uBBox, uBAt, uBPg * .5, .5, p, vec4(0., 0., 1., 0.)); }
float fE(vec2 p){ return tex(tFE, uFEOn, uFEBox, uFEAt, uFEPg, 1., p, vec4(0.)).r; }
float bE(vec2 p){ return tex(tBE, uBEOn, uBEBox, uBEAt, uBEPg, 1., p, vec4(0.)).r; }
// The whole dragon at this frame: R signed distance (prep.js sdByte), G front share, B blurred union, A along the body.
vec4 U(vec2 p){ vec2 uv = (p - uCrop.xy) / uCrop.zw;
  return uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1. ? vec4(1., 0., 0., 0.) : texture(tUN, vec3(uv, uUL)); }

// --- Colour inside the body: two colours (OKLab) along the body, waves sliding along it ------------------------------
float shapeK(float x){ float w = mix(.5, .03, CONTRAST); return smoothstep(.5 - w, .5 + w, x); }
float waveMask(float ph){
  float c = .5 + .5 * cos(TAU * ph);
  float th = .5 + .5 * cos(PI * WAVE_WIDTH);
  float sf = mix(.02, .5, WAVE_SOFT);
  return smoothstep(th - sf, th + sf, c); }
vec3 tint(float ph, float alt){ return mix(uC1, uC2, .5 + .5 * cos(PI * (ph + alt))); }
vec3 chroma(float s, float din, float bl){
  vec3 lab = mix(uC1, uC2, shapeK(clamp(s, 0., 1.)));
  float L = lab.x; vec2 ab = lab.yz;
  // Volume: a lighter core, richer colour near the edges (no darkening around the silhouette).
  float v = smoothstep(2., 26., din);
  L += VOLUME * .08 * v; ab *= 1. + VOLUME * (.5 * (1. - v) - .35 * v);
  float T = uITime;
  float go = T * WAVE_SPEED * .35;
  float warp = WAVE_WARP * 1.4 * (fbm(vec2(s * 2.5, bl * 1.6) + vec2(T * .03, 0.)) - .5);
  vec3 base = vec3(L, ab);
  float ph = s * WAVE_COUNT - go + warp, m = waveMask(ph);
  vec3 lab2 = mix(base, tint(ph, 0.), m * WAVE);
  float core = smoothstep(.45, .95, bl) * WAVE_LAYERS; // a deeper, slower sheet in the body's core
  float ph2 = s * WAVE_COUNT * .65 - go * .55 + warp * 1.5 + .5, m2 = waveMask(ph2);
  vec3 deep = vec3(base.x - .05, base.yz * 1.15);
  lab2 = mix(lab2, mix(deep, tint(ph2, 1.), m2 * WAVE), core);
  m = mix(m, m2, core);
  L = lab2.x; ab = lab2.yz;
  float k = WAVE_CONTRAST * WAVE; // luminous crests, deeper troughs: the body's pulse
  L += k * (.09 * m - .13 * (1. - m)); ab *= 1. + k * .6 * (1. - m);
  // Deeper, richer colours; a white keeps its white.
  L -= DEPTH * .12 * smoothstep(.5, .9, L) * smoothstep(.03, .12, length(ab));
  ab *= (1. + .35 * DEPTH) * SAT;
  return rgbOf(vec3(L, ab)); }

float inCam(vec2 sp){ vec2 q = min(sp - uCam.xy, uCam.xy + uCam.zw - sp); return smoothstep(-.75, .75, min(q.x, q.y)); }
float lineAt(float L, vec2 p){ // slight thickness variation and pencil grain (fixed on the drawing)
  float thr = mix(.5, .22 + .5 * vnoise(p * .018 + 5.), LINE_VAR);
  L = mix(L, smoothstep(thr - .2, thr + .2, L), LINE_VAR);
  vec2 q = mat2(.8, .6, -.6, .8) * p; float pen = fbm(q * vec2(.9, .22));
  return L * mix(1., (.5 + .65 * pen) * (.82 + .18 * step(.25, hash(floor(p * .7)))), PENCIL); }

struct G { vec3 pm; float cover; float tau; vec3 epm; float ea; };

// Head / body joint: ONE source per pixel. OBS blends browser sources in linear light, where two half-covered pixels
// (anti-aliasing, exact when blended in the browser) add up darker: the seam line seen in OBS on 08/12. Inside the
// whole dragon, outside the webcam (where the body is seen), the head's fill is all or nothing and the body fills
// exactly the rest; both are the same colour there, so the hard edge is invisible. Outer edges keep their AA.
float joint(vec2 p, vec2 sp){ return smoothstep(2., 3.5, max(32. - U(p).r * 128., 0.)) * (1. - inCam(sp)); }
float headFill(float g, vec2 p, vec2 sp){ return g > 0. ? mix(g, step(.5, g), joint(p, sp)) : 0.; }
float bodyFill(float g, vec2 p, vec2 sp){
  float h = fB(p).g;
  return g < 1. && h > 0. ? mix(g, max(g, 1. - step(.5, h)), joint(p, sp)) : g; }
/** Where the body is seen beside the head: there the back source draws the frame's diffused light, under the body. */
float glowBack(vec2 p, vec2 sp){
  return (1. - headFill(fB(p).g, p, sp)) * (1. - smoothstep(0., 3., bM(p).b * 64.)) * (1. - inCam(sp)); }

/** One source's half of the dragon at full opacity (one flattened drawing) and its light around it. */
G group(bool front, vec2 p, vec2 sp, float halo){
  G g; g.pm = vec3(0.); g.cover = 0.; g.tau = 1.; g.epm = vec3(0.); g.ea = 0.;
  vec4 t = front ? fB(p) : bB(p);
  vec4 m = front ? fM(p) : bM(p);
  float E = front ? fE(p) : bE(p);
  float fill = front ? headFill(t.g, p, sp) : bodyFill(t.g, p, sp);
  if (t.r + fill + E <= .002 && halo <= .002 && m.a <= .002) return g;
  vec4 u = U(p);
  // Over the webcam only the head and the tail are seen: their edges are their own.
  float camW = front ? inCam(sp) : 0.;
  float din = mix(max(32. - u.r * 128., 0.), m.g * 32., camW);
  float bl = mix(u.b, m.r, camW);
  vec3 C = chroma(u.a * uLen / max(1., uSL), din, bl);
  float L = lineAt(t.r, p);
  vec3 c = C;
  // Shade on the upper edges: where the dragon ends just above, a darker tint of the local colour.
  vec2 up = vec2(0., CEL_OFFSET);
  float s1 = 1. - mix(U(p - up).b, (front ? fM(p - up) : bM(p - up)).r, camW);
  float b1 = smoothstep(.5 - CEL_SOFT, .5 + CEL_SOFT, s1);
  c = mix(c, C * .7, CEL1 * b1);
  float s2 = 1. - mix(U(p - up * 2.1).b, (front ? fM(p - up * 2.1) : bM(p - up * 2.1)).r, camW);
  c = mix(c, C * .43, CEL2 * b1 * smoothstep(.5 - CEL_SOFT, .5 + CEL_SOFT, s2));
  // Luminous core and rim (ghost), a lighter tint of the colour, never white.
  float dw = 1. - .45 * DEPTH;
  c = mix(c, mix(C, vec3(1.), .62 * dw), INNER * .85 * (1. - .25 * DEPTH) * smoothstep(2., 28., din));
  c = mix(c, mix(C, vec3(1.), .72 * dw), RIM * (1. - smoothstep(1.2, 6., din)));
  c *= 1. + FINE_GRAIN * (.075 * (vnoise(p * .75 + 31.) - .5) + .035 * (vnoise(p * .33 + 57.) - .5));
  float fa = mix(FILL_ALPHA, 1., DEPTH * .08);
  fa = mix(fa, 1., FRESNEL * (1. - smoothstep(1., 13., din)));
  // Opaque flattening: fill, then eye, then line; the opacity of each material goes to tau, applied once.
  float wl = L, we = E * (1. - L), wf = fill * (1. - E) * (1. - L);
  float S = wl + we + wf;
  g.pm = uLine * wl + uEye * we + c * wf;
  g.cover = S;
  g.tau = S > 1e-4 ? (wl + we + wf * fa) / S : 1.;
  // Light behind the drawing, all in the line's colour: line glow, eye glow, halo.
  float e = LINE_GLOW * m.a * .8;
  if ((front ? uFEOn : uBEOn) > .5) { float s = 0.;
    for (int i = 0; i < 8; i++) { float an = float(i) * .785; s += front ? fE(p + vec2(cos(an), sin(an)) * 5.) : bE(p + vec2(cos(an), sin(an)) * 5.); }
    e += EYE_GLOW * s / 8. * .9; }
  e = clamp(e + halo, 0., 1.);
  g.epm = uLine * e; g.ea = e;
  return g; }

/** The front's coverage at p (exactly as the front source draws it), for the back's single-object transparency. */
float frontCover(vec2 p){ vec4 t = fB(p); float L = lineAt(t.r, p), E = fE(p);
  return 1. - (1. - L) * (1. - E) * (1. - t.g); }

// The halo each source draws (prep.js halos): over the webcam the head and tail ignore the hidden body.
vec2 halos(vec2 p, vec2 sp, float cf, float cb){
  float hf = HALO * exp(-fM(p).b * 64. / HALO_RADIUS), hb = HALO * exp(-bM(p).b * 64. / HALO_RADIUS);
  float cam = inCam(sp);
  float front = hf * (1. - cf) * (cam + (1. - cam) * (1. - cb));
  float back = max(0., max(hf, hb) * (1. - cf) * (1. - cb) - front) / max(1e-4, 1. - front);
  return clamp(vec2(front, back) * mix(1., CAM_HALO, cam), 0., 1.); }

// --- Webcam frame: thin rounded 16:9 neon, diffused, the two colours turning around it -------------------------------
float sdRR(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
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
  return fract(s / T); }
/** The rounded frame around the webcam, grown so the webcam's square corners stay inside its curve. */
float frameDist(vec2 sp, out vec2 q, out vec2 h){
  h = uCam.zw * .5 + ceil(.3 * FRAME_RADIUS); q = sp - (uCam.xy + uCam.zw * .5);
  return sdRR(q, h, FRAME_RADIUS); }
/** The frame, premultiplied; diffuse: the share of its diffused light (the rest is its line). */
vec4 webcamFrame(vec2 sp, float px, out float diffuse){
  diffuse = 0.;
  if (uFrOn < .5) return vec4(0.);
  vec2 q, h; float d = frameDist(sp, q, h), ad = abs(d);
  if (ad > 15. * FRAME_DIFFUSION + uFrT) return vec4(0.); // its light is below half a level there
  float core = 1. - smoothstep(uFrT * .5 - px * .5, uFrT * .5 + px * .5, ad);
  float sp_ = FRAME_DIFFUSION;
  float glow = .6 * exp(-ad / (sp_ * .5)) + .4 * exp(-ad / (sp_ * 2.5)) * (d > 0. ? 1. : .35);
  float u = fract(perim(q, h, FRAME_RADIUS) + uTime * FRAME_SPEED * uFrS * .02);
  // The colour stays the colour: full brightness, its own saturation (mixed with white, the frame read as white
  // whatever was chosen). The line only gets a touch of white, a neon's core.
  vec3 col = clamp(rgbOf(mix(uF1, uF2, .5 - .5 * cos(TAU * u))), 0., 1.);
  col /= max(.35, max(col.r, max(col.g, col.b)));
  vec3 hot = mix(col, vec3(1.), .16 * core);
  // Intensity: the line up to full, then more diffused light around it (it clipped at once before: no visible change).
  float line = core * min(1., uFrI) * .95, light = glow * FRAME_GLOW * uFrI * 1.15;
  float a = clamp(line + light, 0., 1.);
  diffuse = light / max(1e-4, line + light);
  return vec4(hot * a, a * .85); }

void main(){
  vec2 sp = vec2(gl_FragCoord.x, uCanvas.y - gl_FragCoord.y) * uScene / uCanvas; // OBS canvas pixels
  float px = uScene.x / uCanvas.x;
  vec2 p = (sp - uXf.xy) / uXf.z; // the drawing's own pixels (one placement for dragon, frame and webcam)
  if (uMode == 2) { // Studio's preview: the stand-in webcam, cut like the frame
    vec2 q, h; float d = frameDist(sp, q, h);
    float mm = (1. - smoothstep(-px * .5, px * .5, d)) * step(0., min(min(sp.x - uCam.x, uCam.x + uCam.z - sp.x), min(sp.y - uCam.y, uCam.y + uCam.w - sp.y)));
    if (mm <= 0.) discard;
    vec2 v = (sp - uCam.xy) / uCam.zw;
    vec3 c = mix(vec3(.30, .33, .38), vec3(.18, .16, .16), v.y);
    c = mix(c, vec3(.55, .43, .37), smoothstep(.14, .125, length((v - vec2(.5, .42)) * vec2(1.6, 1.))));
    o = vec4(c * mm, mm); return; }
  if (uMode == 0) {
    // The webcam hides the body: nothing to draw behind it. The mask starts 3 px inside the webcam's box: a real
    // webcam source is rarely placed to the pixel, and a dark gap between the frame and the webcam shows, a body edge
    // over the webcam's first pixels does not.
    vec2 mq = min(sp - uCam.xy, uCam.xy + uCam.zw - sp) - 3. * uXf.z;
    float seen = 1. - uMask * smoothstep(-.75, .75, min(mq.x, mq.y));
    if (seen <= 0.) discard;
    // Front's coverage and opacity at p, exactly as the front source draws them (line opaque, fill at its ghost opacity).
    vec4 tf = fB(p); float Lf = lineAt(tf.r, p), Ef = fE(p);
    float wl = Lf, we = Ef * (1. - Lf), wf = headFill(tf.g, p, sp) * (1. - Ef) * (1. - Lf), S = wl + we + wf;
    vec4 tb = bB(p); float cb = 1. - (1. - tb.r) * (1. - tb.g) * (1. - bE(p));
    G b = group(false, p, sp, halos(p, sp, S, cb).y);
    // Beside the head, the frame's diffused light under the body (the front draws it everywhere else).
    vec4 frB = vec4(0.);
    if (uFrOn > .5) { float P = glowBack(p, sp); if (P > 0.) { float d; frB = webcamFrame(sp, px, d); frB *= P * d; } }
    if (b.cover <= 0. && b.ea <= 0. && frB.a <= 0.) discard;
    float din = mix(max(32. - U(p).r * 128., 0.), fM(p).g * 32., inCam(sp));
    float fa = mix(mix(FILL_ALPHA, 1., DEPTH * .08), 1., FRESNEL * (1. - smoothstep(1., 13., din)));
    float tauF = S > 1e-4 ? (wl + we + wf * fa) / S : 1.;
    // Exact single-object transparency across the two sources (prep.js backFactor).
    float tf_ = OPACITY * tauF, tb_ = OPACITY * b.tau;
    float den = 1. - tf_ * S;
    float k = den < 1e-4 ? 0. : tb_ * (1. - S) / den;
    vec3 pm = b.pm * k; float a = b.cover * k;
    float hide = 1. - S; // the head and the tail hide the body's halo too
    pm += (1. - a) * b.epm * hide; a += (1. - a) * b.ea * hide;
    pm += (1. - a) * frB.rgb; a += (1. - a) * frB.a;
    o = vec4(pm, a) * seen; return; }
  // Front: the webcam frame under the head and the tail.
  float diffuse; vec4 fr = webcamFrame(sp, px, diffuse);
  float cf = frontCover(p);
  vec4 bm = bM(p); float cb = 1. - smoothstep(0., 3., bm.b * 64.); // the body's coverage from its own distance map
  G f = group(true, p, sp, halos(p, sp, cf, cb).x);
  float tf_ = OPACITY * f.tau;
  // The frame's diffused light lies behind the WHOLE dragon: under the head here; beside it, under the body, the back
  // source draws it (glowBack). Laid over the body but under the head, it drew a step along their joint near the
  // frame. Its line stays in front of the body (the body passes behind the webcam).
  if (fr.a > 0. && diffuse > 0.) fr *= 1. - glowBack(p, sp) * diffuse;
  vec3 pm = f.pm * tf_; float a = f.cover * tf_;
  pm += (1. - a) * f.epm; a += (1. - a) * f.ea;
  pm += (1. - a) * fr.rgb; a += (1. - a) * fr.a;
  if (a <= 0.) discard;
  o = vec4(pm, a); }`;

const FORMATS = {
  r8: ['R8', 'RED', 1],
  rg8: ['RG8', 'RG', 2],
  rgba8: ['RGBA8', 'RGBA', 4],
};

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', {
    premultipliedAlpha: true,
    antialias: false,
    alpha: true,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
  });
  if (!gl) throw new Error('WebGL2 indisponible');
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
  gl.useProgram(prog);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
    gl.STATIC_DRAW,
  );
  const loc = gl.getAttribLocation(prog, 'a');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = new Map();
  const u = (n) => {
    if (!U.has(n)) U.set(n, gl.getUniformLocation(prog, n));
    return U.get(n);
  };
  const UNITS = ['tFB', 'tFM', 'tBB', 'tBM', 'tFE', 'tBE', 'tUN'];
  UNITS.forEach((n, i) => gl.uniform1i(u(n), i));
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const params = (target) => {
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  // Empty stand-ins: a source without some data samples zeros (the shader never reads them for anything visible).
  const empty2D = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, empty2D);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
  gl.texSubImage2D(
    gl.TEXTURE_2D,
    0,
    0,
    0,
    1,
    1,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array(4),
  );
  params(gl.TEXTURE_2D);
  const emptyArr = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, emptyArr);
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 1, 1, 1);
  params(gl.TEXTURE_2D_ARRAY);

  /** A baked array: its pages as 2D textures (`heights`), or one 2D array texture (`n` layers). */
  function upload(shape, data) {
    const [ifmt, fmt, bpp] = FORMATS[shape.fmt];
    if (shape.heights) {
      const pages = [];
      let off = 0;
      for (const h of shape.heights) {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl[ifmt], shape.w, h);
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          shape.w,
          h,
          gl[fmt],
          gl.UNSIGNED_BYTE,
          data.subarray(off, off + shape.w * h * bpp),
        );
        params(gl.TEXTURE_2D);
        pages.push({ t, w: shape.w, h });
        off += shape.w * h * bpp;
      }
      return { pages, bytes: off };
    }
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(
      gl.TEXTURE_2D_ARRAY,
      1,
      gl[ifmt],
      shape.w,
      shape.h,
      shape.n,
    );
    gl.texSubImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      0,
      0,
      0,
      shape.w,
      shape.h,
      shape.n,
      gl[fmt],
      gl.UNSIGNED_BYTE,
      data,
    );
    params(gl.TEXTURE_2D_ARRAY);
    return { array: t, bytes: data.length };
  }
  function release(set) {
    for (const a of Object.values(set ?? {})) {
      for (const p of a.pages ?? []) gl.deleteTexture(p.t);
      if (a.array) gl.deleteTexture(a.array);
    }
  }

  function resize() {
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
  }

  /**
   * One frame. `s`: { tex (uploaded set), meta, rec (the frame's baked record), xf [tx, ty, k], cam (scene rect),
   * time, itime, c1, c2, line (OKLab / RGB), frame { on, thickness, intensity, speed }, passes: ['back', 'cam', 'front'] }.
   */
  function draw(s) {
    resize();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!s) return;
    const { meta, tex, rec } = s;
    gl.useProgram(prog);
    gl.bindVertexArray(vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const [W, H] = meta.canvas;
    gl.uniform2f(u('uScene'), W, H);
    gl.uniform2f(u('uCanvas'), canvas.width, canvas.height);
    gl.uniform3f(u('uXf'), ...s.xf);
    gl.uniform4f(u('uCam'), ...s.cam);
    gl.uniform1f(u('uTime'), s.time);
    gl.uniform1f(u('uITime'), s.itime);
    gl.uniform3f(u('uC1'), ...s.c1);
    gl.uniform3f(u('uC2'), ...s.c2);
    gl.uniform3f(u('uF1'), ...s.f1);
    gl.uniform3f(u('uF2'), ...s.f2);
    gl.uniform3f(u('uLine'), ...s.line);
    gl.uniform3f(u('uEye'), ...meta.eyeColor);
    gl.uniform1f(u('uFrOn'), s.frame.on ? 1 : 0);
    gl.uniform1f(u('uFrT'), s.frame.thickness);
    gl.uniform1f(u('uFrI'), s.frame.intensity);
    gl.uniform1f(u('uFrS'), s.frame.speed);
    gl.uniform4f(u('uCrop'), ...meta.crop);
    gl.uniform1f(u('uUL'), rec.u);
    gl.uniform1f(u('uLen'), rec.len);
    gl.uniform1f(u('uSL'), rec.win + (meta.Lfix - rec.win) * DA.attach);
    const bind = (unit, t, kind = gl.TEXTURE_2D) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(kind, t);
    };
    /** A drawing's uniforms and pages (`P` = F or B); returns its placed box (scene px) or null. */
    const side = (P, d, base, maps, eyeUnit, baseUnit, mapUnit) => {
      const b = d && tex[base] ? tex[base].pages[d.page] : null;
      const m = d && tex[maps] ? tex[maps].pages[d.page] : null;
      gl.uniform1f(u(`u${P}On`), b ? 1 : 0);
      gl.uniform1f(u(`u${P}MOn`), m ? 1 : 0);
      bind(baseUnit, b?.t ?? empty2D);
      bind(mapUnit, m?.t ?? empty2D);
      if (d) {
        // Full-resolution page size (the maps' pages are exactly half of it).
        gl.uniform4f(u(`u${P}Box`), ...d.box);
        gl.uniform2f(u(`u${P}At`), ...d.at);
        gl.uniform2f(
          u(`u${P}Pg`),
          b ? b.w : (m?.w ?? 1) * 2,
          b ? b.h : (m?.h ?? 1) * 2,
        );
      }
      const e = d?.eye;
      gl.uniform1f(u(`u${P}EOn`), e && tex.ey ? 1 : 0);
      bind(eyeUnit, e && tex.ey ? tex.ey.pages[e.page].t : empty2D);
      if (e && tex.ey) {
        const pg = tex.ey.pages[e.page];
        gl.uniform4f(u(`u${P}EBox`), ...e.box);
        gl.uniform2f(u(`u${P}EAt`), ...e.at);
        gl.uniform2f(u(`u${P}EPg`), pg.w, pg.h);
      }
      return d ? d.box : null;
    };
    const fd = rec.f >= 0 ? meta.front[rec.f] : null;
    const bd = rec.b >= 0 ? meta.back[rec.b] : null;
    // Front maps are needed by both sources (halo split, din); a missing page samples the empty stand-in.
    const fbox = side('F', fd, 'fb', 'fm', 4, 0, 1);
    const bbox = side('B', bd, 'bb', 'bm', 5, 2, 3);
    bind(6, tex.un?.array ?? emptyArr, gl.TEXTURE_2D_ARRAY);
    const [tx, ty, k] = s.xf;
    const place = (b) => [b[0] * k + tx, b[1] * k + ty, b[2] * k, b[3] * k];
    const quad = (r, mode) => {
      if (!r) return;
      // Only the useful pixels: the box on screen (clipped to the scene).
      const x0 = Math.max(0, r[0]);
      const y0 = Math.max(0, r[1]);
      const x1 = Math.min(W, r[0] + r[2]);
      const y1 = Math.min(H, r[1] + r[3]);
      if (x1 <= x0 || y1 <= y0) return;
      gl.uniform1i(u('uMode'), mode);
      gl.uniform4f(u('uQuad'), x0, y0, x1 - x0, y1 - y0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };
    const union = (a, b) =>
      a && b
        ? [
            Math.min(a[0], b[0]),
            Math.min(a[1], b[1]),
            Math.max(a[0] + a[2], b[0] + b[2]) - Math.min(a[0], b[0]),
            Math.max(a[1] + a[3], b[1] + b[3]) - Math.min(a[1], b[1]),
          ]
        : (a ?? b);
    for (const pass of s.passes) {
      if ((pass === 'back' || pass === 'body') && bbox) {
        gl.uniform1f(u('uMask'), pass === 'body' ? 1 : 0);
        quad(place(bbox), 0);
      }
      if (pass === 'cam') quad(s.cam, 2);
      if (pass === 'front') {
        const R = DA.frameRadius;
        // The frame's glow reach: as far as webcamFrame draws it (its line 0.3 × radius out of the webcam, its light up
        // to 15 × diffusion + thickness beyond). Shorter, the quad cut the light at 68 px: a faint rectangle on dark.
        const g =
          Math.ceil(0.3 * R) +
          Math.ceil(15 * DA.frameDiffusion + s.frame.thickness) +
          1;
        const fr = s.frame.on
          ? [s.cam[0] - g, s.cam[1] - g, s.cam[2] + 2 * g, s.cam[3] + 2 * g]
          : null;
        quad(union(fbox ? place(fbox) : null, fr), 1);
      }
    }
  }

  return { gl, upload, release, draw, resize };
}
