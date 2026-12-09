// Dragon — the extension's preview: the Idle's first frame (the « kit » Raptoru Studio sends to the Core), drawn by the
// very engine of the OBS source (shared/dragon/render.js and model.js, copies of Studio's kept identical by a test)
// around a stand-in webcam. No rotation, no other frame: about 150 Ko once, one small canvas.
import { TICK, frameState, tickOf } from './dragon/model.js';
import { createRenderer } from './dragon/render.js';

/** The kit's bytes (inflated) → `{ meta, arrays }` as the renderer loads them. */
export function parseKit(buf) {
  const view = new DataView(buf);
  const n = view.getUint32(0, true);
  const { meta, parts } = JSON.parse(new globalThis.TextDecoder().decode(new Uint8Array(buf, 4, n)));
  let off = 4 + n;
  const arrays = {};
  for (const p of parts) {
    arrays[p.name] = new Uint8Array(buf, off, p.bytes);
    off += p.bytes;
  }
  return { meta, arrays };
}

/** The Core's answer (`{ parts: [base64…] }`, the gzipped kit) → the inflated bytes. */
export async function inflateKit(parts) {
  const bin = globalThis.atob(parts.join(''));
  const gz = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) gz[i] = bin.charCodeAt(i);
  const stream = new globalThis.Blob([gz]).stream().pipeThrough(new globalThis.DecompressionStream('gzip'));
  return new globalThis.Response(stream).arrayBuffer();
}

// The scene is 1920 × 1080; the preview frames the dragon and the top-left of the webcam (the whole drawing's scale
// and the webcam's top-left corner).
// Re-centred on 09/12 (dragon + frame + halos in the middle of the 16:9 preview, margins tightened).
const VIEW = { x: 374, y: 278, scale: 128 };

/**
 * What the preview draws, from the kit and the colours: Studio's frame and pulse when the kit carries them
 * (`meta.style`, 09/12), else this preview's own values; a dragon dissociated from its webcam on stream (`meta.rel`) is
 * placed the same way around the stand-in webcam. `layout` (or null) replaces the engine's linked placement.
 */
export function previewState(meta, p) {
  const st = meta.style ?? {};
  const n = (v, d) => (Number.isFinite(v) ? v : d);
  const state = {
    enabled: true,
    idle: 'idle',
    idleEpoch: 0,
    timeline: [],
    fps: {},
    look: { color1: p.color1, color2: p.color2, line: p.line, mode: p.mode, speed: n(st.speed, 100) },
    frame: {
      enabled: true,
      thickness: n(st.thickness, 3.2),
      intensity: n(st.intensity, 130),
      speed: n(st.frameSpeed, 150),
      color1: p.frame1,
      color2: p.frame2,
      mode: p.frameMode,
    },
    place: VIEW,
  };
  const r = meta.rel;
  if (!r || ![r.dx, r.dy, r.k, r.ratio].every(Number.isFinite) || !(r.k > 0) || !(r.ratio > 0)) return { state, layout: null };
  const kv = VIEW.scale / 100;
  const k = r.k * kv;
  const w = meta.cam[2] * kv;
  return {
    state,
    layout: {
      xf: [VIEW.x + r.dx * kv - meta.cam[0] * k, VIEW.y + r.dy * kv - meta.cam[1] * k, k],
      cam: [VIEW.x, VIEW.y, w, w * r.ratio],
    },
  };
}

/** Draws the preview in `canvas` at 30 i/s; `palette()` gives the colours to show. Returns `stop()`. Throws without WebGL 2. */
export function mountDragonPreview(canvas, kit, palette) {
  const R = createRenderer(canvas);
  const { meta, arrays } = parseKit(kit);
  const tex = {};
  for (const [name, data] of Object.entries(arrays)) tex[name] = R.upload(meta.files[name], data);
  let raf = 0;
  let last = -1;
  const frame = () => {
    raf = globalThis.requestAnimationFrame(frame);
    const tick = tickOf(Date.now());
    if (tick === last) return;
    last = tick;
    const { state, layout } = previewState(meta, palette());
    const fs = frameState(state, meta, tick * TICK, 'preview');
    if (fs) R.draw({ ...fs, ...layout, meta, tex });
  };
  raf = globalThis.requestAnimationFrame(frame);
  return {
    stop() {
      globalThis.cancelAnimationFrame(raf);
      R.release(tex);
      R.gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
