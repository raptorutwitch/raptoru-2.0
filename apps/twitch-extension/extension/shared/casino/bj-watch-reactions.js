// Casino V1 — Blackjack : les émotes des SPECTATEURS d'une table (docs/CASINO.md § 18.10, mandat du 09/12). Un viewer
// qui regarde une table envoie les mêmes émotes que les joueurs (même bulle de choix, mêmes droits, même rythme : le
// Core décide, bj-reactions.js envoie). Ici : leur affichage. Un spectateur n'a pas de place : son émote apparaît un
// court instant dans une petite bulle avec son pseudo, à un endroit LIBRE du tapis choisi un peu au hasard — jamais sur
// les cartes, les scores, les mises, les paris, les places, les onglets ni une autre bulle ; aucune place libre : elle
// n'est pas affichée. Peu à la fois (MAX_SHOWN), une par spectateur, rien ne capte le toucher, tout s'efface seul.
//
// Activé seulement si le Core l'annonce (`reactions.watch_on`, liste `reactions.watch`) : un Core qui ne connaît pas
// les émotes des spectateurs n'affiche ni bouton ni bulle. Une extension d'avant ne lit pas ces champs.
import { REACTIONS, assetUrl } from '../../assets/casino/reactions/reactions.js';

const BY_ID = new Map(REACTIONS.map((r) => [r.id, r]));
const FRESH_MS = 3500; // plus vieille : jamais rejouée (ouverture, reconnexion, onglet revenu au premier plan)
const SHOW_MS = 2800;
const RISE = 8; // la bulle monte un peu en s'effaçant : cette hauteur lui est réservée aussi
/** Le nombre de bulles à l'écran à la fois, et par spectateur. Un tapis étroit (panneau, téléphone) : moins. */
export const MAX_SHOWN = 4;
export const MAX_SHOWN_NARROW = 2;
export const PER_SENDER = 1;
const NARROW_W = 480;
/** Ce qu'une bulle ne couvre jamais (dans le tapis) ; la barre d'actions est hors du tapis. */
export const PROTECTED = '.dealer, .tot, .cards, .side, .sides__t, .sides__arc text, .spot, .spot > *, .cart, .seat, .freepill, .myseat, .tabs > *, .shoe, .hist, .tip, .rx-edge';
const MARGIN = 8; // autour de chaque zone protégée ; les cartes de la banque et d'une place s'étalent : un peu plus
const MARGIN_CARDS = 16;
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Une bulle de plus est-elle permise ? `live` : les pseudos des bulles à l'écran ; `width` : la largeur du tapis. */
export function admits(live, name, width) {
  return live.length < (width < NARROW_W ? MAX_SHOWN_NARROW : MAX_SHOWN) && live.filter((n) => n === name).length < PER_SENDER;
}

/**
 * Une place libre pour une bulle de `w` × `h` dans un tapis de `W` × `H` : jamais sur un rectangle de `blocked`
 * ({ left, top, right, bottom }, marges comprises), jamais à moins de `edge` du bord. Parmi les places libres, la moitié
 * la plus éloignée du centre de la table (les coins et les bords d'abord), au hasard. null : aucune place libre.
 */
export function pickSpot(W, H, w, h, blocked, rnd = Math.random, { edge = 5, step = 8 } = {}) {
  const free = [];
  for (let y = edge; y + h <= H - edge; y += step)
    for (let x = edge; x + w <= W - edge; x += step)
      if (!blocked.some((b) => x < b.right && x + w > b.left && y < b.bottom && y + h > b.top)) free.push({ x, y });
  if (!free.length) return null;
  const far = (p) => Math.hypot((p.x + w / 2 - W / 2) / W, (p.y + h / 2 - H / 2) / H);
  free.sort((a, b) => far(b) - far(a));
  return free[Math.min(free.length - 1, Math.floor(rnd() * Math.ceil(free.length / 2)))];
}

/**
 * Les émotes des spectateurs d'un écran de table. `felt` : le tapis ; `prefs` : Frame.prefs ({ muted }, la même
 * préférence que les réactions des joueurs).
 */
export function createWatchReactions({ felt, prefs }) {
  let caps = null;
  let lastN = 0;
  let primed = false; // le premier état reçu : ses émotes passées ne sont jamais rejouées
  const layer = document.createElement('div');
  layer.className = 'wrxl';
  layer.setAttribute('aria-hidden', 'true');
  // Une règle de 100 px : l'échelle de l'écran (zoom du composant vidéo, app/fit.js), quelle que soit la façon dont le
  // navigateur la rapporte — les mesures (getBoundingClientRect) reviennent en px du tapis.
  layer.innerHTML = '<i class="wrx-rule"></i>';
  const rule = layer.firstElementChild;
  felt.append(layer);
  const bubbles = () => [...layer.children].filter((n) => n !== rule);

  function show(x) {
    const r = BY_ID.get(x.r);
    const name = String(x.name ?? '').trim();
    if (!r || !name) return null; // une émote inconnue de cette version : ignorée
    const fr = layer.getBoundingClientRect();
    const k = rule.getBoundingClientRect().width / 100 || 1;
    const W = fr.width / k;
    const H = fr.height / k;
    const live = bubbles();
    if (!admits(live.map((n) => n.dataset.from), name, W)) return null;
    const n = document.createElement('span');
    n.className = 'wrx';
    n.dataset.from = name;
    n.innerHTML = `<img class="wrx__img" src="${esc(assetUrl(r.src))}" alt="${esc(r.label ?? '')}" draggable="false" data-glyph="${esc(r.glyph ?? '')}"><b class="wrx__n">${esc(name)}</b>`;
    n.style.visibility = 'hidden';
    layer.append(n);
    const box = (el, m) => {
      const b = el.getBoundingClientRect();
      if (b.width < 1 || b.height < 1) return null;
      // La consigne (.spot) : son cartouche entier quand elle en est un (un coin du tapis) ; en pleine largeur, son contenu.
      if (el.matches('.spot') && b.width > fr.width * 0.6) return null;
      return { left: (b.left - fr.left) / k - m, top: (b.top - fr.top) / k - m, right: (b.right - fr.left) / k + m, bottom: (b.bottom - fr.top) / k + m };
    };
    const blocked = [
      ...[...felt.querySelectorAll(PROTECTED)].map((el) => box(el, el.matches('.dealer, .seat, .myseat') ? MARGIN_CARDS : MARGIN)),
      // Une bulle déjà là monte encore un peu : sa montée lui reste réservée.
      ...live.map((el) => box(el, 4)).map((b) => b && { ...b, top: b.top - RISE }),
    ].filter(Boolean);
    const spot = pickSpot(W, H, n.offsetWidth, n.offsetHeight + RISE, blocked);
    if (!spot) return void n.remove();
    n.style.left = `${spot.x}px`;
    n.style.top = `${spot.y + RISE}px`;
    n.style.visibility = '';
    setTimeout(() => n.remove(), SHOW_MS);
    return n;
  }

  return {
    /** Le Core relaie-t-il les émotes des spectateurs, et ce viewer peut-il en envoyer une ici (identité vérifiée) ? */
    canSend: () => !!caps?.on && !!caps?.watch_on && !!caps?.watch_can,
    /** Une nouvelle table (ou une reconnexion) : rien de l'ancienne n'est rejoué. */
    reset() {
      caps = null;
      lastN = 0;
      primed = false;
      for (const n of bubbles()) n.remove();
    },
    /** Ce que le Core a joint à l'état de la table (`reactions`) : les émotes récentes des spectateurs (`watch`). */
    receive(R) {
      caps = R ?? null;
      const list = Array.isArray(R?.watch) ? R.watch : [];
      const first = !primed;
      primed = !!R;
      const fresh = list.filter((x) => x.n > lastN);
      lastN = Math.max(lastN, ...list.map((x) => Number(x.n) || 0));
      if (first || !caps?.on || !caps?.watch_on) return;
      if (prefs.get().muted) {
        for (const n of bubbles()) n.remove(); // masquées pour ce viewer (la même préférence que celles des joueurs)
        return;
      }
      for (const x of fresh) if (x.age_ms < FRESH_MS) show(x);
    },
    destroy() {
      layer.remove();
    },
  };
}
