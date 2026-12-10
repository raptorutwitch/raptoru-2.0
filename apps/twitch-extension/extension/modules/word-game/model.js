// Jeu des mots (docs/WORD_GAME_EXTENSION.md) — the pure model of the extension's view: what the Core's viewer state
// (`GET /modules/v3/word_game/state`, apps/core-api/src/word-game/viewer-state.ts) says, in words. The Core never sends
// the answer of a word still to find: this model only ever shows its shuffle. It applies no reward rule: the amount of a
// word is the Core's `steps` entry of its age (the game's own computation), its deadlines are the Core's timestamps.

/** The game's own text when nothing is in play (WORD_GAME_PARITY.md § 12.7, `!mots`). */
export const NOTHING_IN_PLAY = 'Aucun mot en cours !';

const hhmm = (iso) =>
  new Date(iso).toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  });
// The narrow no-break space of fr-FR is missing from some weights of the font: a plain no-break space.
export const fmt = (n) =>
  Number(n || 0)
    .toLocaleString('fr-FR')
    .replace(/\u202f/g, '\u00a0');

/** « 0:18 », « 12:05 », « 1 h 05 » (a countdown or an age, ms). */
export function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s >= 3600)
    return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Where a word stands on its reward, at `now` (server time): `fast` speed bonus running, `wait` the normal reward until
 * the age bonus, `grow` the age bonus growing until its cap, `max` capped. Null when the Core sent no deadlines (older).
 */
function phaseOf(w, now) {
  const t = (iso) => Date.parse(iso);
  if (!w.fast_until || !w.bonus_at || !w.max_at) return null;
  if (now < t(w.fast_until))
    return {
      phase: 'fast',
      icon: '⚡',
      label: 'Rapide ×3',
      left: clock(t(w.fast_until) - now),
      title:
        'Bonus de rapidité : ×3 si trouvé avant la fin du compte à rebours',
    };
  if (now < t(w.bonus_at))
    return {
      phase: 'wait',
      icon: '⏳',
      label: 'Bonus âge dans',
      left: clock(t(w.bonus_at) - now),
      title: 'Le bonus d’ancienneté commence à la fin du compte à rebours',
    };
  if (now < t(w.max_at))
    return {
      phase: 'grow',
      icon: '📈',
      label: 'Bonus âge · max',
      left: clock(t(w.max_at) - now),
      title:
        'Le bonus d’ancienneté grandit : ×2 au maximum à la fin du compte à rebours',
    };
  return {
    phase: 'max',
    icon: '✨',
    label: 'Bonus âge max ×2',
    left: null,
    title: 'Bonus d’ancienneté au maximum : ×2',
  };
}

/** The Core's reward at this age (`steps`: [age s, Jetons] at each change); null without steps (older Core). */
export function pointsAt(steps, createdAt, now) {
  if (!Array.isArray(steps) || !steps.length) return null;
  const age = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 1000));
  let points = null;
  for (const [s, p] of steps) {
    if (s > age) break;
    points = p;
  }
  return points;
}

/** One word to find, at `now` (server time): what its card shows and ticks. */
export function wordNow(w, now) {
  const points = pointsAt(w.steps, w.created_at, now);
  return {
    points: points === null ? null : fmt(points),
    age: clock(now - Date.parse(w.created_at)),
    phase: phaseOf(w, now),
  };
}

function bonusesOf(f) {
  const out = [];
  if (f.fast) out.push({ k: 'fast', t: '⚡ Rapide ×3' });
  if (f.golden) out.push({ k: 'golden', t: '🪙 Doré ×4' });
  if (f.age_bonus) out.push({ k: 'age', t: '✨ Ancienneté' });
  if (f.combo > 0) out.push({ k: 'combo', t: `🔗 Combo +${fmt(f.combo)}` });
  if (f.breaker > 0)
    out.push({ k: 'breaker', t: `💥 Breaker +${fmt(f.breaker)}` });
  return out;
}

/**
 * `out` = the façade's answer (`{ enabled, state }`), or null when it could not be read; `now` = the server's time
 * (the client's clock plus its offset to `server_now`). Returns what the view draws.
 */
export function wordGameModel(out, now = Date.now()) {
  const st = out?.state;
  if (!st || typeof st.live !== 'boolean')
    return {
      tone: 'unavailable',
      pill: 'Indisponible',
      note: 'Le Jeu des mots est indisponible pour le moment.',
      empty: null,
      toFind: [],
      found: [],
      foundCount: 0,
      board: null,
    };
  const toFind = (st.to_find ?? []).map((w, i) => ({
    id: String(w.id),
    n: i + 1,
    letters: [...String(w.shuffled ?? '')],
    golden: w.golden === true,
    raw: w,
    ...wordNow(w, now),
  }));
  const found = (st.found ?? []).map((w) => ({
    id: String(w.id),
    word: String(w.word ?? ''),
    golden: w.golden === true,
    points: `+${fmt(w.points)}`,
    by: String(w.found_by ?? ''),
    at: hhmm(w.found_at),
    bonuses: bonusesOf(w),
  }));
  const enabled = out.enabled !== false && st.enabled !== false;
  const [tone, pill, note] = !st.live
    ? ['off', 'Hors live', 'Les mots tombent dans le chat pendant le stream.']
    : !enabled
      ? ['off', 'Coupé', 'Pas de nouveau mot pour le moment.']
      : st.stopped
        ? [
            'stopped',
            'Dernière manche',
            'Plus de nouveau mot pour ce live : les derniers restent à trouver.',
          ]
        : ['live', 'En direct', null];
  const streak =
    st.streak?.holder_name && st.streak.count > 0
      ? { name: st.streak.holder_name, count: st.streak.count }
      : null;
  const best =
    st.best_streak?.count > 0
      ? { name: st.best_streak.name, count: st.best_streak.count }
      : null;
  const leader =
    st.leader?.words > 0
      ? {
          name: st.leader.name,
          words: st.leader.words,
          jetons: fmt(st.leader.jetons),
        }
      : null;
  return {
    tone,
    pill,
    note,
    empty: toFind.length ? null : NOTHING_IN_PLAY,
    toFind,
    found,
    foundCount: Math.max(Number(st.found_count ?? 0), found.length),
    board: st.live ? { leader, streak, best } : null,
  };
}

/** The ids found since the previous read (the view announces them); none on the first read. */
export function newlyFound(previousIds, found) {
  if (!previousIds) return new Set();
  return new Set(
    found
      .filter((w) => !previousIds.has(String(w.id)))
      .map((w) => String(w.id)),
  );
}
