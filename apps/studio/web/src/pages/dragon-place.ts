// Dragon Overlay — the placement group of Studio's screen (docs/DRAGON_OVERLAY.md § 11.1 bis). Linked (default): the
// webcam's top-left and one scale move the dragon, its frame and the webcam together. « Dissocier »: the frame and the
// webcam get their own rectangle (16:9 lock optional), the dragon its offset from the frame and its own scale. Studio
// warns when a placement shows the ends of the body drawn behind the webcam (computed from the bake, server side).

import { esc, fld, ic, numrow } from '../ds/ds.js';

export interface Place {
  x: number;
  y: number;
  scale: number;
  linked: boolean;
  w: number;
  h: number;
  lock: boolean;
  dx: number;
  dy: number;
  dscale: number;
}
export interface Reveal {
  clips: { name: string; frames: number; total: number }[];
  zones: [number, number, number, number][];
}

/** The webcam the animation was drawn for (1022 × 575). */
const DRAWN = [1022, 575] as const;
const r1 = (v: number) => Math.round(v * 10) / 10;

const field = (k: keyof Place, v: number, unit: string, extra = '') =>
  fld(`data-place="${k}" step="1" ${extra}`, v, unit);

export function placeHtml(p: Place, reveal: Reveal | null, idle: string) {
  if (p.linked)
    return `<p class="d-note">Dragon, cadre et webcam <b>liés</b> : ils bougent ensemble. Place le coin haut-gauche de la webcam et son échelle (100 % = 1022 × 575).</p>
      ${numrow('Gauche', field('x', p.x, 'px'), 'placement position x')}
      ${numrow('Haut', field('y', p.y, 'px'), 'placement position y')}
      ${numrow('Échelle', field('scale', p.scale, '%', 'min="10" max="400"'), 'placement taille echelle')}
      <div class="drg-acts"><button type="button" class="d-btn ghost" data-place-act="split">${ic('link')}Dissocier le dragon du cadre</button></div>`;
  return `<p class="d-note">Dragon et cadre <b>dissociés</b>. Le cadre entoure la webcam ; le dragon se place par rapport au cadre. Le corps est toujours masqué par la vraie webcam.</p>
    <h4 class="drg-sub">Cadre et webcam</h4>
    ${numrow('Gauche', field('x', p.x, 'px'), 'cadre webcam position x')}
    ${numrow('Haut', field('y', p.y, 'px'), 'cadre webcam position y')}
    ${numrow('Largeur', field('w', p.w, 'px', 'min="40"'), 'cadre webcam largeur taille')}
    ${numrow('Hauteur', field('h', p.h, 'px', 'min="40"'), 'cadre webcam hauteur taille')}
    <label class="d-row drg-lock" data-k="16:9 rapport verrou"><span>Garder le 16:9</span><input type="checkbox" data-place-lock ${p.lock ? 'checked' : ''}></label>
    <h4 class="drg-sub">Dragon, par rapport au cadre</h4>
    ${numrow('Décalage X', field('dx', p.dx, 'px'), 'dragon position x decalage')}
    ${numrow('Décalage Y', field('dy', p.dy, 'px'), 'dragon position y decalage')}
    ${numrow('Échelle', field('dscale', p.dscale, '%', 'min="10" max="400"'), 'dragon taille echelle')}
    ${revealNote(reveal, idle)}
    <div class="drg-acts"><button type="button" class="d-btn ghost" data-place-act="fit" title="Le dragon reprend la taille et la position dessinées pour cette webcam (largeur ÷ 1022).">Recaler le dragon sur le cadre</button><button type="button" class="d-btn ghost" data-place-act="link" title="Revient au placement lié (Gauche, Haut, Échelle d’avant).">${ic('link')}Lier</button></div>`;
}

/** The warning, in words (null: nothing to say). */
export function revealText(reveal: Reveal | null, idle: string) {
  if (!reveal?.zones.length) return '';
  const where = reveal.clips
    .filter((c) => c.frames)
    .map(
      (c) =>
        `${c.name === idle ? 'Idle' : c.name} ${c.frames}/${c.total} frames`,
    )
    .join(', ');
  return `Bouts du corps visibles : avec ce placement, l’endroit où le corps est coupé derrière la webcam se voit hors de la webcam (${where}). Pour l’éviter : « Recaler le dragon sur le cadre », ou rapprocher le dragon de sa place d’origine.`;
}
const revealNote = (reveal: Reveal | null, idle: string) =>
  reveal?.zones.length
    ? `<p class="d-note bad drg-reveal">${ic('warn')}${esc(revealText(reveal, idle))}</p>`
    : reveal
      ? '<p class="d-note">Aucun bout du corps caché ne devient visible avec ce placement.</p>'
      : '';

/** Over the preview (OBS px): where the cut ends may show. */
export const revealZone = (reveal: Reveal | null) =>
  (reveal?.zones ?? [])
    .map(
      ([x, y, w, h], i) =>
        `<div class="drg-ov-box" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">${i ? '' : `<span>${ic('warn')}Bout du corps visible</span>`}</div>`,
    )
    .join('');

/** A placement field changed: the patch to send (with the 16:9 lock, the other side follows). */
export function placeChange(el: HTMLInputElement, p: Place) {
  if (el.matches('[data-place-lock]')) {
    const lock = el.checked;
    return lock ? { lock, h: r1((p.w * 9) / 16) } : { lock };
  }
  const k = el.dataset.place as keyof Place | undefined;
  if (!k) return null;
  const v = Number(el.value);
  if (!p.linked && p.lock && k === 'w') return { w: v, h: r1((v * 9) / 16) };
  if (!p.linked && p.lock && k === 'h') return { h: v, w: r1((v * 16) / 9) };
  return { [k]: v };
}

/** « Dissocier » starts from the linked rectangle (nothing moves), « Recaler », « Lier ». */
export function placeAct(act: string | undefined, p: Place) {
  const k = p.scale / 100;
  if (act === 'split')
    return {
      linked: false,
      w: r1(DRAWN[0] * k),
      h: r1(DRAWN[1] * k),
      dx: 0,
      dy: 0,
      dscale: p.scale,
    };
  if (act === 'fit')
    return { dx: 0, dy: 0, dscale: r1((p.w / DRAWN[0]) * 100) };
  if (act === 'link') return { linked: true };
  return null;
}
