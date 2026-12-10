// Dragon — the moderators' side in the extension (docs/DRAGON_OVERLAY.md § 12): the « Dragon » section of the moderation
// console (D4) and the Dragon block of the viewer card. The SAME Core actions as Studio › Modération › Dragon (module
// host `admin`, reached through /modules/v3/moderation/dragon/admin/<action>): the history of both sources (Jetons
// purchases, « Couleur Dragon » redemptions), the delays, cancel a pending request (its Jetons back once), refund (Jetons:
// the host's refund of the original debit; channel points: Twitch, once), replay without debit, reset the delays. Each
// action has a reason; the Core checks the permission and journals it — this file decides nothing. Mode, duration and
// price stay Studio's settings: shown here, never changed. Same classes as the console (modules/moderation/moderation.css),
// what is the Dragon's own in modules/dragon/moderation.css.

import { errorLabel, newIdempotencyKey } from './api.js';
import { hostModules, registerModerationSection } from './module-registry.js';

const COLOR = '#43c6b8';
const ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 18c3-1 4-4 4-7a5 5 0 0 1 9-3l3-1-1 4c1 4-2 9-8 9H4z"/><circle cx="14.5" cy="9" r=".8"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => Number(n || 0).toLocaleString('fr-FR');
const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');
const HEX = /^#[0-9a-f]{6}$/i;

const MODE = { global: 'toute la chaîne', individual: 'par viewer', off: 'aucun délai' };
// Studio's words (moderation-dragon.ts), so both screens say the same thing.
const STATUS = { queued: 'En attente', pending: 'En cours', done: 'Appliqué', failed: 'Refusé / échec', refunded: 'Remboursé', canceled: 'Annulé', unknown: 'Incertain' };
const REFUND = { queued: 'remboursement demandé', running: 'remboursement en cours', done: 'points remboursés', failed: 'remboursement refusé par Twitch', unknown: 'remboursement non confirmé' };
const ORIGIN = { points: 'Points de chaîne', rejeu: 'Rejeu (gratuit)', extension: 'Extension' };
// The Dragon's own refusals (the others: api.js errorLabel).
const ERR = {
  self_moderation: 'Tu ne peux pas agir sur ta propre personnalisation.',
  not_pending: 'Cette demande n’est plus en attente.',
  being_applied: 'Studio est en train de l’appliquer : impossible de l’annuler.',
  already_fulfilled: 'Ce rachat a déjà été validé sur Twitch : ses points ne peuvent plus être rendus.',
  reward_not_managed: 'Récompense non créée par Raptoru : Twitch ne laisse pas Raptoru rendre ses points.',
  redemption_not_found: 'Rachat introuvable.',
  activity_not_found: 'Personnalisation introuvable.',
  nothing_to_replay: 'Rien à rejouer.',
  unknown_palette: 'Palette inconnue : impossible de la rejouer.',
  not_available: 'Dragon indisponible pour la modération.',
};
export const dragonErrorText = (e) => {
  const code = e?.code ?? e?.details?.error ?? e?.message;
  return code === 'forbidden' ? 'Action réservée à la modération (permission requise).' : (ERR[code] ?? errorLabel(code));
};

const secs = (ms) => {
  const s = Math.ceil(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
};

/** Pure: the delays line (mode, duration, price, the channel's wait) — what Studio shows above its history. */
export function dragonDelayText(d) {
  if (!d) return '';
  const base = `Délai : <b>${esc(MODE[d.mode] ?? d.mode)}</b>${d.mode === 'off' ? '' : `, ${secs(d.cooldown_s * 1000)}`} · <b>${fmt(d.prix)} J</b> par personnalisation`;
  if (d.mode === 'global') return `${base} · ${d.global_retry_after_ms > 0 ? `encore <b>${secs(d.global_retry_after_ms)}</b> pour toute la chaîne` : 'prêt'}`;
  if (d.mode === 'individual') return `${base} · ${d.viewers?.length ? `${d.viewers.length} en attente` : 'personne en attente'}`;
  return base;
}

/** Pure: the palette of a row — two colours as a swatch, or a reward's palette name. */
export function dragonSwatch(p) {
  if (typeof p === 'string') return `<b>${esc(p.charAt(0).toUpperCase() + p.slice(1))}</b>`;
  if (!p || !HEX.test(p.color1 ?? '')) return '';
  const c2 = HEX.test(p.color2 ?? '') ? p.color2 : p.color1;
  return `<span class="drm-sw" style="background:linear-gradient(90deg,${p.color1},${c2})" aria-hidden="true"></span>`;
}

/** Pure: one history row; `viewer` false in the viewer card (it is his). The buttons are those the Core allows. */
export function dragonRowHtml(r, { viewer = true } = {}) {
  const who = viewer && r.viewer?.id ? `<button class="who" data-act="open-viewer" data-id="${esc(r.viewer.id)}">${esc(r.viewer.name ?? r.viewer.id)}</button> · ` : '';
  const what = [
    `${who}${ORIGIN[r.origin] ?? esc(r.origin)}`,
    r.text ? `« ${esc(r.text)} »` : '',
    r.detail ? esc(r.detail) : '',
    r.refund ? esc(REFUND[r.refund] ?? r.refund) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const amount = r.amount ? `${fmt(r.amount)} ${r.currency === 'points' ? 'pts' : 'J'}` : 'gratuit';
  const btn = (kind, label) => `<button class="btn btn--sm" data-drm="ask-${kind}" data-id="${esc(r.id)}">${label}</button>`;
  const acts = [r.cancelable ? btn('annuler', 'Annuler') : '', r.refundable ? btn('rembourser', 'Rembourser') : '', r.replayable ? btn('rejouer', 'Rejouer') : ''].join('');
  return `<div class="h drm-h"><span class="h__t tnum">${hhmm(r.at)}</span>${dragonSwatch(r.palette)}<span class="h__what">${what}</span>
    <span class="h__st drm-st drm-st--${esc(r.status)}">${esc(STATUS[r.status] ?? r.status)}</span><span class="meta tnum">${amount}</span>${acts ? `<span class="drm-acts">${acts}</span>` : ''}</div>`;
}

/** Pure: the question asked before an action (Studio's words). */
export function dragonAskText(kind, r, one) {
  const who = esc(r?.viewer?.name ?? 'ce viewer');
  if (kind === 'reset') return [one ? `Remettre à zéro le délai de ${esc(one)} ?` : 'Remettre tous les délais du dragon à zéro ?', 'Le prochain changement de couleur est possible tout de suite (extension et points de chaîne).', 'Remettre à zéro'];
  if (kind === 'annuler') return [`Annuler la demande de ${who} ?`, `Elle ne sera pas appliquée ; ${fmt(r?.amount)} Jetons rendus une fois, son délai rendu.`, 'Annuler la demande'];
  if (kind === 'rejouer') return [`Rejouer la personnalisation de ${who} ?`, 'Studio l’applique de nouveau, sans débit et sans prendre de délai.', 'Rejouer'];
  return [
    `Rembourser ${who} ?`,
    r?.currency === 'points' ? `${fmt(r?.amount)} points de chaîne rendus par Twitch, une seule fois (récompense créée par Raptoru).` : `${fmt(r?.amount)} Jetons rendus : le débit d’origine, une seule fois.`,
    'Rembourser',
  ];
}

// The summary of the console's left column (no Dragon in the Core's overview): the last delays any instance read.
let lastDelays = null;

/**
 * The Dragon's moderation, for the console section (`viewerId` null) or one viewer's card. Reads the Core at most every
 * 10 s while shown (the console repaints often), and right after an action.
 */
export function createDragonModeration({ document, client, viewerId = null, repaint = () => {}, now = Date.now }) {
  const win = document.defaultView;
  const node = document.createElement('div');
  node.className = `drm${viewerId ? ' drm--viewer' : ''}`;
  node.innerHTML = '<link rel="stylesheet" href="modules/dragon/moderation.css"><div data-drm-body></div>';
  const body = node.querySelector('[data-drm-body]');
  let items = null;
  let delays = null;
  let failed = '';
  let readAt = 0;
  let reading = false;
  let all = false;
  let ask = null; // { kind, id?, v?, name?, key? }
  let reason = '';
  let busy = false;
  let note = null;
  let noteTimer = 0;
  let gone = false;

  const admin = (action, input) => client.moduleModerationAdmin('dragon', action, input).then((out) => out.result);

  async function read() {
    if (reading || typeof client.moduleModerationAdmin !== 'function') return;
    reading = true;
    readAt = now();
    try {
      const [h, d] = await Promise.all([admin('historique', viewerId ? { viewer_id: viewerId, limit: 5 } : { limit: 50 }), admin('delais', null)]);
      items = h?.items ?? [];
      delays = d ?? null;
      lastDelays = delays ? { ...delays, at: now() } : lastDelays;
      failed = '';
    } catch (e) {
      failed = dragonErrorText(e);
    } finally {
      reading = false;
    }
    if (gone) return;
    draw();
    if (!viewerId) repaint();
  }

  const mine = () => (viewerId ? delays?.viewers?.find((v) => v.viewer_id === viewerId) ?? null : null);

  function askHtml() {
    if (!ask) return '';
    const r = ask.id ? items?.find((x) => x.id === ask.id) : null;
    const [q, sub, yes] = dragonAskText(ask.kind, r, ask.name);
    return `<div class="drm-ask"><p><b>${q}</b> ${sub}</p>
      <input class="drm-reason" data-reason maxlength="200" placeholder="Motif (obligatoire, gardé dans le journal)" aria-label="Motif" value="${esc(reason)}">
      <div class="drm-acts"><button class="btn btn--sm btn--primary" data-drm="do"${busy ? ' disabled' : ''}>${yes}</button><button class="btn btn--sm" data-drm="close">Retour</button></div></div>`;
  }

  function draw() {
    if (gone) return;
    const focus = document.activeElement?.matches?.('[data-reason]') && node.contains(document.activeElement);
    const caret = focus ? document.activeElement.selectionStart : null;
    let b = note ? `<div class="statenote drm-note drm-note--${note.tone}" role="status">${esc(note.text)}</div>` : '';
    const rows = items ?? [];
    if (viewerId) {
      const w = mine();
      // Nothing to say about this viewer: no block at all (the card stays short).
      if (!rows.length && !w && !ask && !note) {
        body.innerHTML = '';
        return;
      }
      b += `<div class="sec"><span>Dragon</span></div>`;
      if (w)
        b += `<div class="limit limit--cooldown">${CLOCK}<span class="grow ellipsis">Délai Dragon (par viewer)</span><span class="timer tnum" data-until="${now() + w.retry_after_ms}"></span>
          <button class="btn btn--sm" data-drm="ask-reset" data-v="${esc(w.viewer_id)}" data-name="${esc(w.viewer_name)}">Remettre à zéro</button></div>`;
      b += askHtml();
      b += rows.length ? `<div class="rows hist">${rows.map((r) => dragonRowHtml(r, { viewer: false })).join('')}</div>` : '';
    } else {
      b += delays ? `<div class="statenote drm-delay">${CLOCK}<span>${dragonDelayText(delays)}</span></div><p class="fine">Mode, durée et prix : réglés dans Studio.</p>` : '';
      b += askHtml();
      if (delays?.mode === 'individual' && delays.viewers?.length)
        b += `<div class="sec"><span>En attente · ${delays.viewers.length}</span></div><div class="rows">${delays.viewers
          .map(
            (v) => `<div class="row drm-wait"><button class="who" data-act="open-viewer" data-id="${esc(v.viewer_id)}">${esc(v.viewer_name)}</button><span class="grow"></span>
              <span class="timer tnum" data-until="${now() + v.retry_after_ms}"></span><button class="btn btn--sm" data-drm="ask-reset" data-v="${esc(v.viewer_id)}" data-name="${esc(v.viewer_name)}">Remettre à zéro</button></div>`,
          )
          .join('')}</div>`;
      const shown = all ? rows : rows.slice(0, 10);
      const more = rows.length > 10 ? `<button class="linkish" data-drm="toggle">${all ? 'Moins' : `Tout · ${rows.length}`}</button>` : '';
      b += `<div class="sec"><span>Personnalisations</span>${more}</div>`;
      b += shown.length
        ? `<div class="rows hist">${shown.map((r) => dragonRowHtml(r)).join('')}</div>`
        : `<div class="empty">${failed ? esc(failed) : items ? 'Aucune personnalisation pour l’instant.' : 'Lecture…'}</div>`;
    }
    body.innerHTML = b;
    // The timers of the console (data-until) are refreshed by its own tick; a first value here.
    body.querySelectorAll('[data-until]').forEach((n) => {
      const s = Math.max(0, Math.ceil((Number(n.dataset.until) - now()) / 1000));
      n.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    });
    if (focus) {
      const input = body.querySelector('[data-reason]');
      input?.focus({ preventScroll: true });
      if (caret != null) input?.setSelectionRange(caret, caret);
    }
  }

  const say = (text, tone = 'ok') => {
    note = { text, tone };
    win?.clearTimeout(noteTimer);
    noteTimer = win?.setTimeout(() => {
      note = null;
      draw();
    }, 4000);
  };

  async function run() {
    const why = reason.trim().slice(0, 200);
    if (!ask || busy) return;
    if (!why) {
      say(errorLabel('reason_required'), 'error');
      return draw();
    }
    const r = ask.id ? items?.find((x) => x.id === ask.id) : null;
    busy = true;
    draw();
    try {
      if (ask.kind === 'reset') {
        await admin('reset_delai', { ...(ask.v ? { viewer_id: ask.v } : {}), reason: why });
        say('Délai remis à zéro.');
      } else if (ask.kind === 'annuler') {
        await admin('annuler', { activity_id: r.id, reason: why });
        say('Demande annulée, Jetons rendus.');
      } else if (ask.kind === 'rejouer') {
        // One key per question: a resent click (or a retry after a lost answer) makes ONE replay (the Core keeps it).
        await admin('rejouer', { [r.origin === 'points' ? 'redemption_id' : 'activity_id']: r.id, reason: why, key: ask.key });
        say('Envoyée à Studio.');
      } else if (r?.currency === 'points') {
        await admin('rembourser_points', { redemption_id: r.id, reason: why });
        say('Remboursement des points demandé à Twitch.');
      } else {
        await client.moduleModerationRefund(r.id, why);
        say('Jetons remboursés.');
      }
      ask = null;
      reason = '';
    } catch (e) {
      say(dragonErrorText(e), 'error');
    } finally {
      busy = false;
    }
    draw();
    void read();
  }

  function act(name, el) {
    if (name === 'close') ask = null;
    else if (name === 'toggle') all = !all;
    else if (name === 'do') return void run();
    else if (name.startsWith('ask-')) {
      ask = { kind: name.slice(4), id: el?.dataset.id ?? null, v: el?.dataset.v ?? '', name: el?.dataset.name ?? '', key: newIdempotencyKey() };
      reason = '';
    }
    draw();
  }

  node.addEventListener('input', (e) => {
    if (e.target.matches?.('[data-reason]')) reason = e.target.value;
  });
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches?.('[data-reason]')) {
      e.preventDefault?.();
      void run();
    }
  });
  node.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-drm]');
    if (!b || b.disabled || !node.contains(b)) return;
    e.stopPropagation();
    act(b.dataset.drm, b);
  });

  return {
    node,
    /** Called by the console at each repaint: the last read, a new one when it is older than 10 s. */
    paint() {
      if (now() - readAt > 10_000) void read();
      draw();
    },
    headEnd: () =>
      `<button class="icon-btn icon-btn--sm hact" data-xact="ask-reset" data-tip="Remettre tous les délais à zéro" aria-label="Remettre tous les délais à zéro">${CLOCK}</button>`,
    /** A head button (`data-xact`): handed here by the console. */
    action: (name) => act(name, null),
    destroy() {
      gone = true;
      win?.clearTimeout(noteTimer);
    },
  };
}

/** Pure: the left column's summary from the last delays read (no Dragon in the Core's overview). */
export function dragonSummary(d, t = Date.now()) {
  if (!d) return { st: 'active', text: 'Couleurs du dragon' };
  if (d.mode === 'off') return { st: 'active', text: 'Sans délai' };
  if (d.mode === 'individual') return { st: 'active', text: d.viewers?.length ? `${d.viewers.length} en attente` : 'Délai par viewer' };
  const until = (d.at ?? t) + (d.global_retry_after_ms ?? 0);
  return { st: 'active', text: until > t ? `Délai · <span class="tnum" data-until="${until}"></span>` : 'Prêt' };
}

// The console's « Dragon » line: present when the Core offers the Dragon (the session's module list).
registerModerationSection({
  key: 'dragon',
  label: 'Dragon',
  color: COLOR,
  icon: ICON,
  available: () => hostModules().some((m) => m.id === 'dragon'),
  summary: () => dragonSummary(lastDelays),
  mount: ({ document, client, repaint }) => createDragonModeration({ document, client, repaint }),
  viewer: ({ document, client, viewerId, repaint }) => createDragonModeration({ document, client, viewerId, repaint }),
});
