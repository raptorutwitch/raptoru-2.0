// Dragon — « Mes presets » (docs/DRAGON_OVERLAY.md § 11.2): the viewer's named combinations, free, kept by the Core for
// the viewer's account (module `dragon`, actions `preset_enregistrer` / `preset_supprimer`, `presets` in its state).
// A compact carousel: arrows, mouse wheel on PC, finger swipe on mobile (native scroll with snap points). One click loads
// a preset into the preview; applying it to the stream stays the module's purchase.
import { newIdempotencyKey } from './api.js';

const MESSAGES = {
  invalid_preset: 'Nom ou couleurs invalides (24 caractères au plus).',
  presets_full: 'Tu as déjà 60 presets : supprimes-en un d’abord.',
  rate_limited: 'Doucement : réessaie dans une minute.',
  identity_required: 'Partage ton identité Twitch pour garder tes presets.',
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Pure: the colours of a preset card (dragon gradient or solid, line, frame). */
export function presetLook(p) {
  const c2 = p.mode === 'solid' ? p.color1 : p.color2;
  const f2 = p.frameMode === 'solid' ? p.frame1 : p.frame2;
  return `background:linear-gradient(135deg,${p.color1},${c2});box-shadow:inset 0 0 0 2px ${p.line},0 0 0 2px ${p.frame1},0 0 0 4px ${f2}`;
}

/** Pure: a new preset id (the Core accepts [A-Za-z0-9_-]{6,40}); an update keeps the preset's own id. */
export function newPresetId(now = Date.now(), rnd = Math.random()) {
  return `p${now.toString(36)}${Math.floor(rnd * 1e9).toString(36)}`;
}

export function createDragonPresets({ document, client, module, palette, onLoad, refresh }) {
  const node = document.createElement('div');
  node.className = 'rp-dragon__presets';
  node.innerHTML = `<div class="rp-dragon__phead"><span>Mes presets</span><button type="button" class="rp-dragon__plink" data-p="new">+ Enregistrer</button></div>
    <div class="rp-dragon__carousel"><button type="button" class="rp-dragon__arrow" data-p="prev" aria-label="Presets précédents">‹</button><div class="rp-dragon__track" data-p-slot="track" role="listbox" aria-label="Mes presets"></div><button type="button" class="rp-dragon__arrow" data-p="next" aria-label="Presets suivants">›</button></div>
    <form class="rp-dragon__pform" data-p-slot="form" hidden><input type="text" maxlength="24" required aria-label="Nom du preset" placeholder="Nom du preset"><button type="submit">OK</button><button type="button" data-p="cancel" aria-label="Annuler">×</button></form>
    <div class="rp-dragon__ptools" data-p-slot="tools" hidden><button type="button" data-p="update">Mettre à jour</button><button type="button" data-p="rename">Renommer</button><button type="button" data-p="delete">Supprimer</button></div>
    <p class="rp-dragon__pnote" data-p-slot="note" role="status"></p>`;
  const $ = (s) => node.querySelector(`[data-p-slot="${s}"]`);
  const track = $('track');
  const form = $('form');
  const input = form.querySelector('input');
  let list = [];
  let shown = '';
  let selected = null;
  let editing = null; // 'new' | 'rename'
  let armedDelete = false;
  let busy = false;

  const note = (text) => {
    $('note').textContent = text;
  };
  const tools = () => {
    const p = list.find((x) => x.id === selected);
    $('tools').hidden = !p || !!editing;
    const del = node.querySelector('[data-p="delete"]');
    del.textContent = armedDelete ? 'Confirmer ?' : 'Supprimer';
    del.classList.toggle('is-armed', armedDelete);
  };
  const draw = () => {
    const key = JSON.stringify([list, selected]);
    if (key !== shown) {
      shown = key;
      track.innerHTML = list.length
        ? list
            .map(
              (p) =>
                `<button type="button" role="option" aria-selected="${p.id === selected}" class="rp-dragon__card${p.id === selected ? ' is-on' : ''}" data-preset="${esc(p.id)}" title="${esc(p.name)}"><i style="${presetLook(p.palette)}"></i><span>${esc(p.name)}</span></button>`,
            )
            .join('')
        : '<p class="rp-dragon__pempty">Règle tes couleurs, puis « Enregistrer ».</p>';
    }
    tools();
  };

  const save = async (input) => {
    if (busy) return;
    busy = true;
    note('');
    try {
      await client.moduleAct(module.id, 'preset_enregistrer', input, newIdempotencyKey());
      selected = input.id;
      await refresh();
    } catch (e) {
      note(MESSAGES[e?.code] ?? 'Le preset n’a pas pu être enregistré. Réessaie.');
    } finally {
      busy = false;
    }
  };
  const remove = async (id) => {
    if (busy) return;
    busy = true;
    try {
      await client.moduleAct(module.id, 'preset_supprimer', { id }, newIdempotencyKey());
      selected = null;
      await refresh();
    } catch (e) {
      note(MESSAGES[e?.code] ?? 'Le preset n’a pas pu être supprimé. Réessaie.');
    } finally {
      busy = false;
    }
  };
  const edit = (mode, value = '') => {
    editing = mode;
    form.hidden = !mode;
    input.value = value;
    if (mode) input.focus({ preventScroll: true });
    tools();
  };

  node.addEventListener('click', (e) => {
    const card = e.target.closest?.('[data-preset]');
    const act = e.target.closest?.('[data-p]')?.dataset.p;
    if (card) {
      const p = list.find((x) => x.id === card.dataset.preset);
      if (!p) return;
      selected = p.id;
      armedDelete = false;
      onLoad({ ...p.palette });
      draw();
      return;
    }
    const p = list.find((x) => x.id === selected);
    if (act === 'prev' || act === 'next')
      track.scrollBy({ left: (act === 'next' ? 1 : -1) * track.clientWidth * 0.8, behavior: 'smooth' });
    else if (act === 'new') edit('new');
    else if (act === 'cancel') edit(null);
    else if (act === 'rename' && p) edit('rename', p.name);
    else if (act === 'update' && p) void save({ id: p.id, name: p.name, palette: palette() });
    else if (act === 'delete' && p) {
      if (!armedDelete) {
        armedDelete = true;
        return tools();
      }
      armedDelete = false;
      void remove(p.id);
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return;
    const p = list.find((x) => x.id === selected);
    const mode = editing;
    edit(null);
    if (mode === 'rename' && p) void save({ id: p.id, name, palette: p.palette });
    else void save({ id: newPresetId(), name, palette: palette() });
  });
  // PC: the mouse wheel scrolls the carousel sideways (only when it can move: the page keeps its own scroll otherwise).
  track.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || track.scrollWidth <= track.clientWidth) return;
      track.scrollLeft += e.deltaY;
      e.preventDefault();
    },
    { passive: false },
  );

  draw();
  return {
    node,
    /** The Core's list (`presets`); null = no shared identity (said plainly, nothing offered). */
    set(next) {
      const off = !Array.isArray(next);
      node.classList.toggle('is-off', off);
      list = off ? [] : next;
      if (selected && !list.some((p) => p.id === selected)) selected = null;
      if (off) note(MESSAGES.identity_required);
      else if ($('note').textContent === MESSAGES.identity_required) note('');
      draw();
    },
  };
}
