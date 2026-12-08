/* global location, document, EventSource, fetch, requestAnimationFrame, setTimeout, URLSearchParams, BroadcastChannel */
// Dragon Overlay — the OBS browser source (docs/DRAGON_OVERLAY.md § 10), served by Studio, token in the URL hash.
// `?layer=front`: head + tail + the webcam frame (above the webcam); `?layer=back`: body (below); `?layer=preview`:
// both around a stand-in webcam (Studio's preview). The baked data is loaded once onto the GPU (nothing loads on
// screen), then each 30 i/s tick of the shared clock draws one frame: both sources show the same frame at the same time.
import { LAYERS, TICK, createPhaseLock, frameState } from './model.js';
import { createRenderer } from './render.js';

const token = location.hash.slice(1);
const asked = new URLSearchParams(location.search).get('layer');
const layer = asked === 'back' || asked === 'preview' ? asked : 'front';
const canvas = document.getElementById('c');
// Studio's preview: a dark stage (OBS sources stay transparent).
if (layer === 'preview') document.body.style.background = '#14161c';
const note = document.getElementById('note');

let R = null;
try {
  R = createRenderer(canvas);
} catch (e) {
  note.textContent = `Dragon : ${e.message}`;
}
let state = null;
let meta = null;
let tex = null;
let loading = null;
let last = -1;
let dirty = true;
let blank = false;

async function load(key) {
  loading = key;
  const q = `t=${encodeURIComponent(token)}`;
  const set = {};
  try {
    const m = await (await fetch(`bake/${key}/meta.json?${q}`)).json();
    for (const name of LAYERS[layer].arrays) {
      const shape = m.files?.[name];
      if (!shape) continue;
      const r = await fetch(`bake/${key}/${name}.bin?${q}`);
      if (!r.ok) throw new Error(`${name} ${r.status}`);
      const data = new Uint8Array(await r.arrayBuffer());
      if (loading !== key) break;
      set[name] = R.upload(shape, data);
    }
    if (loading !== key) return R.release(set);
    R.release(tex);
    tex = set;
    meta = m;
    loading = null;
    dirty = true;
  } catch {
    // Studio restarting, a bake being rewritten: the page keeps what it shows and tries again.
    R.release(set);
    loading = null;
    setTimeout(() => {
      if (state?.bake?.key === key && meta?.key !== key) void load(key);
    }, 2000);
  }
}

function onState(s) {
  state = s;
  dirty = true;
  const key = s.bake?.key ?? null;
  if (R && key && key !== meta?.key && key !== loading) void load(key);
}

// Ticks stay in step with OBS's own frames (see createPhaseLock): the front source decides, the back source follows.
const lock = createPhaseLock();
const clock =
  layer !== 'preview' && typeof BroadcastChannel === 'function'
    ? new BroadcastChannel('raptoru-dragon-clock')
    : null;
if (clock && layer === 'back') clock.onmessage = (e) => lock.plan(e.data);

function frame() {
  requestAnimationFrame(frame);
  const now = Date.now();
  if (layer !== 'back') {
    const plan = lock.measure(now);
    if (plan) clock?.postMessage(plan);
  }
  if (!R) return;
  const tick = lock.tick(now);
  if (tick === last && !dirty) return;
  last = tick;
  dirty = false;
  const fs =
    meta && meta.key === state?.bake?.key
      ? frameState(state, meta, tick * TICK, layer)
      : null;
  if (!fs) {
    if (!blank) R.draw(null);
    blank = true;
    return;
  }
  blank = false;
  R.draw({ ...fs, meta, tex });
}

canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
// A lost GPU context (driver reset): the simplest sure way back is a fresh page.
canvas.addEventListener('webglcontextrestored', () => location.reload());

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
requestAnimationFrame(frame);
