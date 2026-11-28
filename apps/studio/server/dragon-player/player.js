/* global location, document, EventSource, fetch, createImageBitmap, requestAnimationFrame, setTimeout, URLSearchParams */
// Dragon Overlay — the OBS browser source (docs/DRAGON_OVERLAY.md), served by Studio, token in the URL hash.
// `?layer=front`: head + tail (above the webcam); `?layer=back`: body (below); `?layer=preview`: both around a stand-in
// webcam (Studio's preview). Every image is preloaded (only its visible box kept in memory) before the page uses a
// manifest, so nothing ever loads on screen; the idle and the animations are drawn in the same canvas, so going from
// one to the other is just the next frame. Nothing runs while nothing moves: no timer, one animation frame loop only
// while an animation plays, the idle loops or a colour glides.
import {
  STAGES,
  blend,
  canvasFilter,
  colorMatrix,
  frameAt,
  layerImage,
  matrixValues,
  moving,
  rainbowBase,
} from './model.js';

const token = location.hash.slice(1);
const asked = new URLSearchParams(location.search).get('layer');
const layer = asked === 'back' || asked === 'preview' ? asked : 'front';
const root = document.getElementById('root');
const matrix = document.getElementById('mx');

let state = null;
let manifest = null;
let bitmaps = new Map();
let loadingVersion = null;
let raf = 0;
/** The appearance on screen, the one it glides to, and when the glide started. */
let shown = null;
let tween = null;

/** One drawing surface per source: the recoloured layers (in a wrapper for the rainbow) and the fixed ones. */
function stage(kind) {
  const el = document.createElement('div');
  el.className = 'stage';
  const wrap = document.createElement('div');
  wrap.className = 'wrap';
  const tint = document.createElement('canvas');
  wrap.append(tint);
  el.append(wrap);
  return { kind, el, wrap, tint, fixed: null, sig: { tint: '', fixed: '' } };
}
const stages =
  layer === 'preview' ? [stage('back'), stage('front')] : [stage(layer)];
const cam = layer === 'preview' ? document.createElement('div') : null;
if (cam) {
  cam.id = 'cam';
  cam.textContent = 'Webcam';
}
root.append(stages[0].el);
if (cam) root.append(cam);
if (stages[1]) root.append(stages[1].el);

function size() {
  const c = manifest?.canvas ?? { w: 1920, h: 1080 };
  for (const s of stages) {
    for (const [part, cv] of [
      ['tint', s.tint],
      ['fixed', s.fixed],
    ])
      if (cv && (cv.width !== c.w || cv.height !== c.h)) {
        cv.width = c.w;
        cv.height = c.h;
        s.sig[part] = '';
      }
  }
  if (cam && state?.previewCam) {
    const p = state.previewCam;
    Object.assign(cam.style, {
      left: `${(p.x / c.w) * 100}%`,
      top: `${(p.y / c.h) * 100}%`,
      width: `${(p.w / c.w) * 100}%`,
      height: `${(p.h / c.h) * 100}%`,
    });
  }
}

/** Draws only what changed: a held drawing (same images) is not redrawn. */
function draw(t) {
  const f = frameAt(state, manifest, t);
  for (const s of stages)
    for (const part of ['tint', 'fixed']) {
      const cv = s[part];
      if (!cv) continue;
      const ids = f
        ? STAGES[s.kind][part].map((k) =>
            layerImage(manifest, state.idle, f, k),
          )
        : [];
      const sig = ids.join(',');
      if (sig === s.sig[part]) continue;
      s.sig[part] = sig;
      const ctx = cv.getContext('2d');
      ctx.clearRect(0, 0, cv.width, cv.height);
      for (const id of ids) {
        const b = id && bitmaps.get(id);
        const box = id && manifest.images[id];
        if (b && box) ctx.drawImage(b, box[0], box[1]);
      }
    }
}

function paint(p) {
  const m = colorMatrix(p.rainbow ? { ...p, color: rainbowBase(p.color) } : p);
  matrix.setAttribute('values', matrixValues(m));
  const filter = canvasFilter(p, m);
  for (const s of stages) {
    s.tint.style.filter = filter;
    s.wrap.classList.toggle('rainbow', !!p.rainbow);
    s.wrap.style.setProperty('--rb', `${p.rainbowSeconds}s`);
  }
  for (const s of stages) s.el.style.opacity = String(p.opacity / 100);
}

/** The appearance the page should reach: invisible when the dragon is off. */
const target = () => {
  const a = state.appearance;
  return state.enabled && manifest ? a : { ...a, opacity: 0 };
};

function tick() {
  raf = 0;
  const t = Date.now();
  if (tween) {
    const k = tween.ms ? Math.min(1, (t - tween.at) / tween.ms) : 1;
    shown = k >= 1 ? tween.to : blend(tween.from, tween.to, k);
    paint(shown);
    if (k >= 1) tween = null;
  }
  // Switched off: the last frame stays while it fades out, then the canvas is emptied.
  if (state.enabled || !tween) draw(t);
  if (tween || moving(state, manifest, t)) raf = requestAnimationFrame(tick);
}
const kick = () => {
  if (!raf) raf = requestAnimationFrame(tick);
};

function glideTo(to) {
  if (JSON.stringify(to) === JSON.stringify(tween?.to ?? shown)) return;
  if (!shown) {
    shown = to;
    paint(to);
    return;
  }
  tween = { from: shown, to, at: Date.now(), ms: state.transitionMs };
}

/** Loads a manifest's images (keeping those already loaded), then switches to it in one go: never a missing frame. */
async function load(version) {
  if (loadingVersion === version) return;
  loadingVersion = version;
  try {
    const r = await fetch(`manifest?t=${encodeURIComponent(token)}`, {
      cache: 'no-store',
    });
    const m = await r.json();
    if (!m || m.version !== version) throw new Error('manifest moved');
    const keys = stages.flatMap((s) => [
      ...STAGES[s.kind].tint,
      ...STAGES[s.kind].fixed,
    ]);
    const need = new Set();
    for (const a of Object.values(m.animations))
      for (const k of keys)
        for (const id of a.layers[k] ?? []) if (id) need.add(id);
    const next = new Map();
    await Promise.all(
      [...need].map(async (id) => {
        const old = bitmaps.get(id);
        if (old) return next.set(id, old);
        const [x, y, w, h] = m.images[id];
        const res = await fetch(`img/${id}.png?t=${encodeURIComponent(token)}`);
        if (!res.ok) throw new Error(`image ${id}`);
        next.set(id, await createImageBitmap(await res.blob(), x, y, w, h));
      }),
    );
    if (loadingVersion !== version) {
      for (const [id, b] of next) if (!bitmaps.has(id)) b.close();
      return;
    }
    for (const [id, b] of bitmaps) if (!next.has(id)) b.close();
    bitmaps = next;
    // The fixed layers' canvas exists only when the manifest has some.
    for (const s of stages) {
      const has = STAGES[s.kind].fixed.some((k) =>
        Object.values(m.animations).some((a) => a.layers[k]),
      );
      if (has && !s.fixed) {
        s.fixed = document.createElement('canvas');
        s.sig.fixed = '';
        s.el.append(s.fixed);
      } else if (!has && s.fixed) {
        s.fixed.remove();
        s.fixed = null;
      }
    }
    manifest = m;
    size();
    glideTo(target());
    kick();
  } catch {
    // Studio restarting, a file being rewritten: the page keeps what it shows and tries again.
    loadingVersion = null;
    setTimeout(
      () => state && state.manifest === version && load(version),
      2000,
    );
  }
}

function onState(s) {
  state = s;
  if (!s.manifest) {
    manifest = null;
    loadingVersion = null;
  } else if (s.manifest !== manifest?.version) void load(s.manifest);
  size();
  glideTo(target());
  kick();
}

// One stream per source; the browser reconnects on its own and Studio sends the whole state again (resynchronised).
const events = new EventSource(
  `events?t=${encodeURIComponent(token)}&layer=${layer}`,
);
events.addEventListener('state', (e) => {
  try {
    onState(JSON.parse(e.data));
  } catch {
    /* a damaged message: the next one carries the whole state */
  }
});
