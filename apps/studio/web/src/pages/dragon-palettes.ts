// Dragon Overlay — the ten official palettes of the channel-points reward « Couleur Dragon » (docs/DRAGON_OVERLAY.md
// § 11.4). They live in the Core (module `dragon`, admin action `palettes`, through the module relay): an edit applies
// to the next redemption, without a Studio release. Each palette: its name and other names (what viewers write), the
// dragon's colours, the line (and halo), the frame; « Défaut » restores one palette, « Tout par défaut » all of them.

import { confirmBox, esc, run, toast } from '../ds/ds.js';
import { postJson } from '../http.js';
import { swatch, type ColorMode } from './dragon-presets.js';

interface Def {
  name: string;
  label: string;
  aliases: string[];
  color1: string;
  color2: string;
  mode: ColorMode;
  line: string;
  frame1: string;
  frame2: string;
  frameMode: ColorMode;
}
interface Res {
  result: { palettes: Def[]; defaults: Def[] };
}

const URL = '/api/modules/dragon/admin/palettes';
const COLS: [keyof Def, string][] = [
  ['color1', 'Dragon 1'],
  ['color2', 'Dragon 2'],
  ['line', 'Trait et halo'],
  ['frame1', 'Cadre 1'],
  ['frame2', 'Cadre 2'],
];

export function mountDragonPalettes(el: HTMLElement) {
  let list: Def[] = [];
  let defaults: Def[] = [];
  let open = '';

  const load = (input: unknown) =>
    postJson<Res>(URL, { input }).then((r) => {
      list = r.result.palettes.map((p) => ({ ...p }));
      defaults = r.result.defaults;
      draw();
    });

  const row = (
    p: Def,
  ) => `<details class="drg-pal" data-pal="${esc(p.name)}" ${open === p.name ? 'open' : ''}>
      <summary>${swatch(p)}<b>${esc(p.label)}</b><small class="d-muted">${esc(p.aliases.join(', '))}</small></summary>
      <div class="drg-line"><span>Nom</span><input type="text" maxlength="24" data-f="label" value="${esc(p.label)}" aria-label="Nom de la palette"></div>
      <div class="drg-line"><span>Autres noms</span><input type="text" data-f="aliases" value="${esc(p.aliases.join(', '))}" placeholder="séparés par des virgules" aria-label="Autres noms"></div>
      ${COLS.map(([k, l]) => `<div class="drg-line"><span>${l}</span><input type="color" data-f="${k}" value="${esc(p[k] as string)}" aria-label="${l}"></div>`).join('')}
      <label class="drg-chk"><input type="checkbox" data-f="mode" ${p.mode === 'gradient' ? 'checked' : ''}>Dragon en dégradé</label>
      <label class="drg-chk"><input type="checkbox" data-f="frameMode" ${p.frameMode === 'gradient' ? 'checked' : ''}>Cadre en dégradé</label>
      <button type="button" class="d-btn ghost" data-default="${esc(p.name)}">Défaut</button>
    </details>`;

  const draw = () => {
    el.innerHTML = `<h3>Palettes « Couleur Dragon » <small>récompense de points de chaîne</small></h3>
      ${list.map(row).join('')}
      <div class="drg-line">
        <button type="button" class="d-btn pri" data-pal-save>Enregistrer</button>
        <button type="button" class="d-btn ghost" data-pal-reset>Tout par défaut</button>
      </div>
      <small class="d-muted">Gardées par le Core : un changement vaut dès le rachat suivant. Les couleurs simples (rouge, bleu…) et « aléatoire » restent réservées.</small>`;
  };

  el.addEventListener(
    'toggle',
    (e) => {
      const d = e.target as HTMLDetailsElement;
      if (d.open) open = d.dataset.pal ?? '';
      else if (open === d.dataset.pal) open = '';
    },
    true,
  );

  el.addEventListener('input', (e) => {
    const i = e.target as HTMLInputElement;
    const p = list.find(
      (x) => x.name === i.closest<HTMLElement>('[data-pal]')?.dataset.pal,
    );
    const f = i.dataset.f as keyof Def | undefined;
    if (!p || !f) return;
    if (f === 'aliases')
      p.aliases = i.value
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);
    else if (f === 'mode' || f === 'frameMode')
      p[f] = i.checked ? 'gradient' : 'solid';
    else (p[f] as string) = i.value;
    const sum = i.closest('details')?.querySelector('summary');
    if (sum)
      sum.innerHTML = `${swatch(p)}<b>${esc(p.label)}</b><small class="d-muted">${esc(p.aliases.join(', '))}</small>`;
  });

  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.default) {
      const d = defaults.find((x) => x.name === b.dataset.default);
      const i = list.findIndex((x) => x.name === b.dataset.default);
      if (d && i >= 0) list[i] = { ...d, aliases: [...d.aliases] };
      draw();
      toast('Valeurs par défaut remises : pense à enregistrer.');
    } else if (b.hasAttribute('data-pal-save'))
      void run(b, () => load({ palettes: list }), 'Palettes enregistrées.');
    else if (b.hasAttribute('data-pal-reset'))
      void confirmBox({
        title: 'Tout remettre par défaut ?',
        body: 'Les dix palettes reprennent leurs noms, autres noms et couleurs d’origine.',
        yes: 'Remettre par défaut',
      }).then(
        (ok) =>
          ok && run(b, () => load({ reset: true }), 'Palettes par défaut.'),
      );
  });

  void load(null).catch((e: Error) => {
    el.innerHTML = `<h3>Palettes « Couleur Dragon »</h3><small class="d-muted">Core injoignable : ${esc(e.message)}</small>`;
  });
}
