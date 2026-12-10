// Jeu des mots (docs/ROADMAP.md § 3.3 A) — the view of the extension's module (shell v2, loaded on opening). The words
// still to find as letter tiles (their shuffle, exactly what `!mots` gives: the Core never sends their answer), the
// words found in this live with who found them and when (the golden word marked), the progress of the live and the
// streak. It follows the chat by itself: a short read of the Core's viewer state while the view is open and the page
// visible (app/store.js poller) — no `!mots` to type. It decides nothing and sends nothing.
import { createPoller } from '../../app/store.js';
import { newlyFound, wordGameModel } from './model.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** Live: a find shows within a few seconds; off live or unreadable: a slow check only. */
const LIVE_MS = 4000;
const IDLE_MS = 20000;
const FLASH_MS = 2600;

export function view(ctx) {
  const { document, client } = ctx;
  const node = document.createElement('div');
  node.className = 'wg';
  node.innerHTML = `
    <div class="wg-band" data-k="band" role="status"></div>
    <div class="wg-scroll"><div data-k="body"></div></div>`;
  const $ = (k) => node.querySelector(`[data-k="${k}"]`);

  let out = null; // the façade's last GOOD answer (a failed read keeps what is shown)
  let loaded = false; // one read done (good or not)
  let tone = 'unavailable';
  let seen = null; // ids of the words found at the last read (null before the first one)
  let flash = new Set();
  let flashTimer = null;
  let destroyed = false;

  const tiles = (letters, cls = '') =>
    `<span class="wg-tiles${cls}" aria-hidden="true">${letters.map((l) => `<i>${esc(l)}</i>`).join('')}</span>`;

  /** Written only when it changed: an identical read redraws nothing (no restarted animation, no repeated announce). */
  const written = {};
  const put = (k, html) => {
    if (written[k] === html) return;
    written[k] = html;
    $(k).innerHTML = html;
  };

  function render() {
    if (!loaded) return put('band', '<p class="wg-status">Chargement…</p>');
    const m = wordGameModel(out);
    tone = m.tone;
    node.dataset.tone = m.tone;
    put('band', `
      <p class="wg-status"><span class="wg-dot" aria-hidden="true"></span>${esc(m.status)}</p>
      ${m.progress ? `<div class="wg-progress"><span>${m.progress.found} trouvé${m.progress.found > 1 ? 's' : ''} sur ${m.progress.total}</span><b style="--wg-p:${m.progress.pct}%" role="progressbar" aria-valuemin="0" aria-valuemax="${m.progress.total}" aria-valuenow="${m.progress.found}" aria-label="Mots trouvés pendant ce live"></b></div>` : ''}
      ${m.streak ? `<p class="wg-streak">${esc(m.streak)}</p>` : ''}`);
    if (m.tone === 'unavailable') return put('body', '');
    const toFind = m.toFind.length
      ? `<ul class="wg-list">${m.toFind
          .map(
            (w) => `<li class="wg-word${w.golden ? ' is-golden' : ''}" aria-label="Mot mélangé ${esc(w.letters.join(''))}${w.golden ? ', mot doré' : ''}">
              ${tiles(w.letters)}
              <small>${w.golden ? '<em class="wg-gold">🪙 doré x4</em>' : ''}${esc(w.since)}</small>
            </li>`,
          )
          .join('')}</ul>`
      : `<p class="wg-empty">${esc(m.empty)}</p>`;
    const found = m.found.length
      ? `<h3 class="wg-h">Trouvés pendant ce live</h3><ul class="wg-list wg-list--found">${m.found
          .map(
            (w) => `<li class="wg-found${w.golden ? ' is-golden' : ''}${flash.has(w.id) ? ' is-new' : ''}">
              <span class="wg-check" aria-hidden="true">✓</span>
              <span class="wg-found__main"><b>${esc(w.word)}</b>${w.golden ? '<em class="wg-gold">🪙 doré</em>' : ''}${w.fast ? '<em class="wg-fast" title="Trouvé en moins de 30 s">⚡</em>' : ''}
                <small>par <span class="wg-who">${esc(w.by)}</span> à ${esc(w.at)}</small></span>
              <span class="wg-pts">${esc(w.points)}</span>
            </li>`,
          )
          .join('')}</ul>`
      : '';
    put('body', `<h3 class="wg-h">À trouver</h3>${toFind}${found}`);
  }

  const poller = createPoller({
    async run() {
      let ok = true;
      try {
        out = await client.moduleState('word_game');
      } catch {
        ok = false; // a lost read: the last good state stays on screen (never blanked by one network hiccup)
      }
      loaded = true;
      if (destroyed) return ok;
      const found = ok ? (out?.state?.found ?? []) : [];
      const fresh = ok ? newlyFound(seen, found) : new Set();
      if (ok) seen = new Set(found.map((w) => String(w.id)));
      if (fresh.size) {
        flash = fresh;
        clearTimeout(flashTimer);
        flashTimer = setTimeout(() => {
          flash = new Set();
          for (const el of node.querySelectorAll('.wg-found.is-new')) el.classList.remove('is-new');
        }, FLASH_MS);
      }
      render();
      return ok;
    },
    interval: (failed) => (!failed && tone !== 'off' && tone !== 'unavailable' ? LIVE_MS : IDLE_MS),
  });

  render();
  return {
    node,
    start() {
      void poller.now();
    },
    destroy() {
      destroyed = true;
      poller.stop();
      clearTimeout(flashTimer);
    },
  };
}
