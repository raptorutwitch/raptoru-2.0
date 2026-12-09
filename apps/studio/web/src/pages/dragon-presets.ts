// Dragon Overlay — the colour presets of Studio's screen (docs/DRAGON_OVERLAY.md § 11.1): the current combination saved
// under a name, each preset a button showing its colours (frame around, dragon inside, line between), applied in one
// click with the 2 s fade; renamed, updated with the current colours or deleted from its menu. The list lives in the
// dragon's settings (Studio's runtime folder): it survives a restart.

import { confirmBox, esc, ic, menu, run, toast } from '../ds/ds.js';

export type ColorMode = 'gradient' | 'solid';
export interface Palette {
  color1: string;
  color2: string;
  line: string;
  mode: ColorMode;
  frame1: string;
  frame2: string;
  frameMode: ColorMode;
}
export interface Preset {
  name: string;
  palette: Palette;
}
interface Colours {
  look: { color1: string; color2: string; line: string; mode: ColorMode };
  frame: { color1: string; color2: string; mode: ColorMode };
  presets: Preset[];
}

const MAX = 40;
const KEYS = [
  'color1',
  'color2',
  'line',
  'mode',
  'frame1',
  'frame2',
  'frameMode',
] as const;

export const paletteOf = ({ look, frame }: Colours): Palette => ({
  color1: look.color1,
  color2: look.color2,
  line: look.line,
  mode: look.mode,
  frame1: frame.color1,
  frame2: frame.color2,
  frameMode: frame.mode,
});
const same = (a: Palette, b: Palette) => KEYS.every((k) => a[k] === b[k]);

/** The preset's colours in small: the frame's ring, the dragon inside, the line between them. */
export const swatch = (p: Palette) => {
  const c2 = p.mode === 'solid' ? p.color1 : p.color2;
  const f2 = p.frameMode === 'solid' ? p.frame1 : p.frame2;
  return `<i class="drg-sw" style="--c1:${esc(p.color1)};--c2:${esc(c2)};--ln:${esc(p.line)};--f1:${esc(p.frame1)};--f2:${esc(f2)}" aria-hidden="true"></i>`;
};

export function presetsHtml(s: Colours) {
  const cur = paletteOf(s);
  const list = s.presets.length
    ? `<div class="drg-presets">${s.presets
        .map((x, i) => {
          const on = same(x.palette, cur);
          return `<div class="drg-preset"><button type="button" class="drg-preset-go${on ? ' on' : ''}" data-preset="${i}" aria-pressed="${on}" title="Appliquer (fondu de 2 s)">${swatch(x.palette)}<span>${esc(x.name)}</span></button><button type="button" class="d-btn ghost drg-preset-more" data-preset-menu="${i}" aria-label="Options de ${esc(x.name)}">${ic('more')}</button></div>`;
        })
        .join('')}</div>`
    : '<small class="d-muted">Aucun preset : règle les couleurs, puis enregistre-les sous un nom.</small>';
  const full = s.presets.length >= MAX;
  return `${list}<button type="button" class="d-btn ghost drg-preset-save" data-preset-save ${full ? `disabled title="${MAX} presets au plus"` : ''}>${swatch(cur)}Enregistrer les couleurs actuelles</button>`;
}

/** A name to type, checked as it is typed (Electron has no window.prompt): the trimmed name, or null. */
export const askName = (o: {
  title: string;
  body: string;
  value?: string;
  yes: string;
  taken: (name: string) => boolean;
}) =>
  new Promise<string | null>((res) => {
    const d = document.createElement('dialog');
    d.className = 'd-dlg';
    d.innerHTML = `<div class="d-dlg__b"><h2>${esc(o.title)}</h2><p>${esc(o.body)}</p><label class="d-dlg__r drg-ask"><span>Nom</span><input class="d-in" type="text" data-name maxlength="${MAX}" spellcheck="false" value="${esc(o.value ?? '')}"></label><small class="drg-ask-err" data-err></small></div><div class="d-dlg__a"><button type="button" class="d-btn ghost" data-no>Annuler</button><button type="button" class="d-btn pri" data-yes>${esc(o.yes)}</button></div>`;
    (document.querySelector('dialog[open]') ?? document.body).append(d);
    d.showModal();
    const input = d.querySelector<HTMLInputElement>('[data-name]')!;
    const err = d.querySelector<HTMLElement>('[data-err]')!;
    const yes = d.querySelector<HTMLButtonElement>('[data-yes]')!;
    const why = () => {
      const n = input.value.trim();
      return !n ? 'Donne un nom.' : o.taken(n) ? 'Ce nom est déjà pris.' : '';
    };
    const check = () => {
      err.textContent = input.value.trim() ? why() : '';
      yes.disabled = !!why();
    };
    const end = (v: string | null) => {
      d.close();
      setTimeout(() => d.remove(), 240);
      res(v);
    };
    d.addEventListener('cancel', (e) => {
      e.preventDefault();
      end(null);
    });
    input.addEventListener('input', check);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !why()) end(input.value.trim());
    });
    yes.onclick = () => end(input.value.trim());
    d.querySelector<HTMLElement>('[data-no]')!.onclick = () => end(null);
    check();
    input.select();
  });

const REFUS = {
  invalid_presets:
    'Preset refusé (nom de 1 à 40 caractères, unique ; 40 presets au plus).',
  invalid_palette: 'Couleurs refusées.',
};

/**
 * A click in the presets (apply, save, the menu of one). `post` sends to Studio and refreshes the screen. Returns
 * whether the click was the presets'.
 */
export function presetClick(
  b: HTMLElement,
  s: Colours,
  post: (path: string, body: unknown) => Promise<void>,
) {
  const list = s.presets;
  const save = (presets: Preset[]) => post('/api/dragon/settings', { presets });
  const taken = (name: string, except = -1) =>
    list.some(
      (x, i) => i !== except && x.name.toLowerCase() === name.toLowerCase(),
    );
  if (b.dataset.preset) {
    const x = list[Number(b.dataset.preset)];
    if (x)
      void run(
        b,
        () => post('/api/dragon/palette', { palette: x.palette }),
        `« ${x.name} » appliqué`,
        REFUS,
      );
    return true;
  }
  if (b.matches('[data-preset-save]')) {
    void askName({
      title: 'Enregistrer les couleurs',
      body: 'Le dragon, son trait et le cadre webcam tels qu’ils sont maintenant.',
      yes: 'Enregistrer',
      taken: (n) => taken(n),
    }).then((name) => {
      if (name)
        void run(
          b,
          () => save([...list, { name, palette: paletteOf(s) }]),
          `« ${name} » enregistré`,
          REFUS,
        );
    });
    return true;
  }
  if (!b.dataset.presetMenu) return false;
  const i = Number(b.dataset.presetMenu);
  const x = list[i];
  if (!x) return true;
  const at = (next: Preset) => list.map((p, j) => (j === i ? next : p));
  menu(b, esc(x.name), [
    {
      label: 'Renommer',
      icon: 'note',
      run: () =>
        void askName({
          title: 'Renommer le preset',
          body: `Nouveau nom pour « ${x.name} ».`,
          value: x.name,
          yes: 'Renommer',
          taken: (n) => taken(n, i),
        }).then((name) => {
          if (name && name !== x.name)
            void run(
              b,
              () => save(at({ ...x, name })),
              'Preset renommé',
              REFUS,
            );
        }),
    },
    {
      label: 'Mettre à jour avec les couleurs actuelles',
      icon: 'repeat',
      disabled: same(x.palette, paletteOf(s)),
      run: () =>
        void run(
          b,
          async () => {
            await save(at({ ...x, palette: paletteOf(s) }));
            toast(`« ${x.name} » mis à jour`, {
              undo: () => void save(list),
            });
          },
          '',
          REFUS,
        ),
    },
    '-',
    {
      label: 'Supprimer',
      icon: 'trash',
      kind: 'bad',
      run: () =>
        void confirmBox({
          title: `Supprimer « ${x.name} » ?`,
          body: 'Ses couleurs ne sont pas changées sur le dragon.',
          yes: 'Supprimer',
        }).then((yes) => {
          if (yes)
            void run(
              b,
              () => save(list.filter((_, j) => j !== i)),
              'Preset supprimé',
              REFUS,
            );
        }),
    },
  ]);
  return true;
}
