// Jeu des mots (docs/WORD_GAME_EXTENSION.md) — the view of the extension's module (shell v2, loaded on opening). A
// compact info panel (how to play, the live's status), the live's board (leading viewer, current streak, best streak,
// « Historique »), and a card per word to find in the chat's order: its shuffle as letter tiles (exactly what `!mots`
// gives: the Core never sends the answer), the Jetons it pays if found now, golden or not, the countdown of its speed
// bonus or of its age bonus. Amounts and deadlines are the Core's (viewer-state.ts): the view only ticks them locally.
//
// Realtime: one read of the state, then a long-poll of its version (`/modules/v3/word_game/changes`, a bare version
// that the Core answers as soon as a word is found, a new word falls or Studio acts); a new version → one re-read. A
// slow safety read, a resync after a lost connection and when the page becomes visible again. A Core without the
// long-poll (404): the former short poll. It decides nothing and sends nothing.
import { createPoller, everySecond } from '../../app/store.js';
import { newlyFound, wordGameModel, wordNow } from './model.js';

const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  );
/** Long-poll wait (the Core caps it at 25 s). */
const WAIT_MS = 20_000;
/** With the long-poll: a safety re-read this often. Without (older Core): live, a find shows within a few seconds. */
const SAFETY_MS = 60_000;
const LIVE_MS = 4000;
const IDLE_MS = 20000;
const TOAST_MS = 4500;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

export function view(ctx) {
  const { document, client } = ctx;
  const node = document.createElement('div');
  node.className = 'wg';
  node.innerHTML = `
    <section class="wg-info"><div class="wg-info__in" data-k="info"></div><p class="wg-toast" data-k="toast" role="status" aria-live="polite" hidden></p></section>
    <div class="wg-board" data-k="board"></div>
    <div class="wg-head" data-k="head"></div>
    <div class="wg-scroll"><div data-k="words"></div></div>
    <div class="wg-pop" data-k="pop" hidden>
      <div class="wg-pop__sheet" role="dialog" aria-modal="true" aria-labelledby="wg-pop-title">
        <header class="wg-pop__head"><h3 id="wg-pop-title">📜 Historique du live</h3><button type="button" class="wg-pop__close" data-act="close" aria-label="Fermer l’historique">✕</button></header>
        <div class="wg-pop__body" data-k="history"></div>
      </div>
    </div>`;
  const $ = (k) => node.querySelector(`[data-k="${k}"]`);

  let out = null; // the façade's last GOOD answer (a failed read keeps what is shown)
  let loaded = false; // one read done (good or not)
  let offset = 0; // server clock − client clock, from the last read
  let version = null;
  let realtime = true; // false: the Core has no long-poll (older), the short poll instead
  let tone = 'unavailable';
  let seen = null; // ids of the words found at the last read (null before the first one)
  let toastTimer = null;
  let destroyed = false;
  let wake = null; // resolves the follow loop's wait for a visible page
  let lastOk = true; // the last read's outcome
  const now = () => Date.now() + offset;

  const tiles = (letters) =>
    `<span class="wg-tiles" aria-hidden="true">${letters.map((l) => `<i>${esc(l)}</i>`).join('')}</span>`;

  /** Written only when it changed: an identical read redraws nothing (no restarted animation, no repeated announce). */
  const written = {};
  const put = (k, html) => {
    if (written[k] === html) return;
    written[k] = html;
    $(k).innerHTML = html;
  };

  const phaseHtml = (p) =>
    p
      ? `<span class="wg-phase" title="${esc(p.title)}"><i aria-hidden="true">${p.icon}</i>${esc(p.label)}${p.left ? ` <b>${esc(p.left)}</b>` : ''}</span>`
      : '';
  const amountHtml = (points) =>
    points === null
      ? ''
      : `<span class="wg-amt" title="Jetons gagnés si tu le trouves maintenant"><i aria-hidden="true">🪙</i><b>${esc(points)}</b><small>Jetons</small></span>`;

  function renderHistory(m) {
    put(
      'history',
      m.found.length
        ? `<ol class="wg-hist">${m.found
            .map(
              (f) => `<li class="wg-hist__row${f.golden ? ' is-golden' : ''}">
                <b class="wg-hist__word">${esc(f.word)}</b>
                <span class="wg-hist__pts">${esc(f.points)}</span>
                <span class="wg-hist__meta"><span class="wg-who">${esc(f.by)}</span> · ${esc(f.at)}</span>
                ${f.bonuses.length ? `<span class="wg-hist__bonus">${f.bonuses.map((b) => `<em class="wg-b wg-b--${b.k}">${esc(b.t)}</em>`).join('')}</span>` : ''}
              </li>`,
            )
            .join(
              '',
            )}</ol>${m.foundCount > m.found.length ? `<p class="wg-hist__more">+ ${m.foundCount - m.found.length} mots plus anciens</p>` : ''}`
        : '<p class="wg-hist__none">Aucun mot trouvé pendant ce live pour l’instant.</p>',
    );
  }

  function render() {
    if (!loaded) return put('info', '<p class="wg-info__text">Chargement…</p>');
    const m = wordGameModel(out, now());
    tone = m.tone;
    node.dataset.tone = m.tone;
    put(
      'info',
      `<span class="wg-info__ico" aria-hidden="true">🔤</span>
      <p class="wg-info__text"><b>Remets les lettres dans l’ordre</b> et écris le mot dans le chat.${m.note ? `<small>${esc(m.note)}</small>` : ''}</p>
      <span class="wg-pill"><i aria-hidden="true"></i>${esc(m.pill)}</span>`,
    );
    const b = m.board;
    put(
      'board',
      b
        ? `<span class="wg-stat wg-stat--lead" title="Le plus de mots trouvés pendant ce live"><i aria-hidden="true">👑</i><span><small>En tête</small>${b.leader ? `<b>${esc(b.leader.name)}</b><em>${b.leader.words} mot${b.leader.words > 1 ? 's' : ''}<span class="wg-stat__jt"> · ${esc(b.leader.jetons)}</span></em>` : '<b class="is-none">Personne</b>'}</span></span>
          <span class="wg-stat wg-stat--streak" title="Mots trouvés d’affilée par le même viewer"><i aria-hidden="true">🔥</i><span><small>Série</small>${b.streak ? `<b>${esc(b.streak.name)}</b><em>×${b.streak.count}</em>` : '<b class="is-none">Aucune</b>'}</span></span>
          <span class="wg-stat wg-stat--best" title="La meilleure série de ce live"><i aria-hidden="true">🏆</i><span><small>Record live</small>${b.best ? `<b>${esc(b.best.name)}</b><em>×${b.best.count}</em>` : '<b class="is-none">—</b>'}</span></span>`
        : '',
    );
    $('board').hidden = !b;
    put(
      'head',
      m.tone === 'unavailable'
        ? ''
        : `<h3 class="wg-h">À trouver${m.toFind.length ? `<em>${m.toFind.length}</em>` : ''}</h3>
          ${b ? `<button type="button" class="wg-histbtn" data-act="history" aria-haspopup="dialog"><i aria-hidden="true">📜</i>Historique<em>${m.foundCount}</em></button>` : ''}`,
    );
    if (m.tone === 'unavailable') return put('words', '');
    put(
      'words',
      m.toFind.length
        ? `<ol class="wg-grid">${m.toFind
            .map(
              (
                w,
              ) => `<li class="wg-card${w.golden ? ' is-golden' : ''}" data-id="${esc(w.id)}" data-phase="${w.phase?.phase ?? ''}" aria-label="Mot ${w.n} : ${esc(w.letters.join(''))}${w.golden ? ', mot doré' : ''}">
                <div class="wg-card__top"><span class="wg-num">#${w.n}</span>${w.golden ? '<span class="wg-chip wg-chip--gold">🪙 Doré ×4</span>' : ''}<span class="wg-age" title="Tombé dans le chat il y a"><i aria-hidden="true">🕑</i><b>${esc(w.age)}</b></span></div>
                ${tiles(w.letters)}
                <div class="wg-card__foot"><span data-t="amt">${amountHtml(w.points)}</span><span data-t="phase">${phaseHtml(w.phase)}</span></div>
              </li>`,
            )
            .join('')}</ol>`
        : `<p class="wg-empty"><i aria-hidden="true">💤</i>${esc(m.empty)}<small>${m.tone === 'live' ? 'Le prochain mot tombe bientôt dans le chat.' : ''}</small></p>`,
    );
    if (!$('pop').hidden) renderHistory(m);
  }

  /** Every second: the amounts, ages and countdowns of the cards, from the server's dates (no request). */
  function tick() {
    const words = out?.state?.to_find;
    if (!words?.length) return;
    const t = now();
    for (const w of words) {
      const el = node.querySelector(
        `.wg-card[data-id="${CSS.escape(String(w.id))}"]`,
      );
      if (!el) continue;
      const n = wordNow(w, t);
      el.dataset.phase = n.phase?.phase ?? '';
      const age = el.querySelector('.wg-age b');
      if (age) age.textContent = n.age;
      const amt = amountHtml(n.points);
      const a = el.querySelector('[data-t="amt"]');
      if (a && a.innerHTML !== amt) a.innerHTML = amt;
      const ph = phaseHtml(n.phase);
      const p = el.querySelector('[data-t="phase"]');
      if (p && p.innerHTML !== ph) p.innerHTML = ph;
    }
  }

  function toast(m, ids) {
    const f = m.found.filter((w) => ids.has(w.id));
    if (!f.length) return;
    const el = $('toast');
    el.innerHTML = f
      .map(
        (w) =>
          `<span><i aria-hidden="true">✅</i><b>${esc(w.word)}</b> trouvé par <span class="wg-who">${esc(w.by)}</span> <em>${esc(w.points)}</em></span>`,
      )
      .join('');
    el.hidden = false;
    el.classList.remove('is-in');
    void el.offsetWidth; // restart the entrance
    el.classList.add('is-in');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), TOAST_MS);
  }

  async function read() {
    let ok = true;
    try {
      const sent = Date.now();
      const next = await client.moduleState('word_game');
      const server = Date.parse(next?.state?.server_now ?? '');
      if (Number.isFinite(server)) offset = server - (sent + Date.now()) / 2;
      out = next;
      version = next?.state?.version ?? null;
      if (!version) realtime = false; // a Core without the long-poll's version
    } catch {
      ok = false; // a lost read: the last good state stays on screen (never blanked by one network hiccup)
    }
    loaded = true;
    lastOk = ok;
    if (destroyed) return ok;
    const found = ok ? (out?.state?.found ?? []) : [];
    const fresh = ok ? newlyFound(seen, found) : new Set();
    if (ok) seen = new Set(found.map((w) => String(w.id)));
    render();
    if (fresh.size) toast(wordGameModel(out, now()), fresh);
    return ok;
  }

  const poller = createPoller({
    run: read,
    interval: (failed) =>
      failed
        ? IDLE_MS
        : realtime
          ? SAFETY_MS
          : tone !== 'off' && tone !== 'unavailable'
            ? LIVE_MS
            : IDLE_MS,
  });

  /** The long-poll: a new version → one re-read. Paused while the page is hidden; a failure backs off then resyncs. */
  async function follow() {
    let fails = 0;
    while (!destroyed && realtime) {
      if (document.visibilityState === 'hidden') {
        await new Promise((ok) => (wake = ok));
        continue;
      }
      try {
        const r = await client.moduleChanges('word_game', version, WAIT_MS);
        fails = 0;
        if (!destroyed && r?.version && r.version !== version) {
          const before = version;
          await poller.now();
          // Never a tight loop: a failing read, or a read that did not reach the announced version.
          if (!lastOk || version === before) await sleep(2000);
        }
      } catch (e) {
        if (e?.status === 404 || e?.code === 'not_available') {
          realtime = false; // an older Core: the short poll takes over
          void poller.now();
          return;
        }
        fails += 1;
        await sleep(Math.min(30_000, 1000 * 2 ** fails));
        if (!destroyed) await poller.now(); // the connection is back: resync
      }
    }
  }

  const onVisible = () => {
    if (document.visibilityState !== 'visible' || destroyed) return;
    void poller.now(); // resync on resume
    wake?.();
    wake = null;
  };

  const openHistory = () => {
    renderHistory(wordGameModel(out, now()));
    $('pop').hidden = false;
    node.querySelector('.wg-pop__close')?.focus();
  };
  const closeHistory = () => {
    $('pop').hidden = true;
    node.querySelector('[data-act="history"]')?.focus();
  };
  node.addEventListener('click', (e) => {
    const act = e.target.closest?.('[data-act]')?.dataset.act;
    if (act === 'history') openHistory();
    else if (act === 'close' || e.target === $('pop')) closeHistory();
  });
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('pop').hidden) {
      e.stopPropagation();
      closeHistory();
    }
  });

  let stopTick = null;
  render();
  return {
    node,
    start() {
      document.addEventListener('visibilitychange', onVisible);
      stopTick = everySecond(tick);
      void poller.now().then(() => follow());
    },
    destroy() {
      destroyed = true;
      poller.stop();
      stopTick?.();
      wake?.();
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(toastTimer);
    },
  };
}
