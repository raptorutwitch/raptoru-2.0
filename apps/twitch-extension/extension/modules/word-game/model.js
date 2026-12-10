// Jeu des mots (docs/ROADMAP.md § 3.3 A) — the pure model of the extension's view: what the Core's viewer state
// (`GET /modules/v3/word_game/state`, apps/core-api/src/word-game/viewer-state.ts) says, in words. The Core never sends
// the answer of a word still to find: this model only ever shows its shuffle, and decides nothing.

/** The game's own text when nothing is in play (WORD_GAME_PARITY.md § 12.7, `!mots`). */
export const NOTHING_IN_PLAY = 'Aucun mot en cours !';

const since = (iso, now) => {
  const min = Math.floor(Math.max(0, now - Date.parse(iso)) / 60_000);
  if (min < 1) return 'à l’instant';
  return min < 60 ? `depuis ${min} min` : `depuis ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
};
const hhmm = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
// The narrow no-break space of fr-FR is missing from some weights of the font: a plain no-break space.
const fmt = (n) => Number(n || 0).toLocaleString('fr-FR').replace(/\u202f/g, '\u00a0');

/** The streak as `!streakmot` says it (§ 12.8), shortened for the band. */
export function streakLine(streak) {
  const n = Number(streak?.count ?? 0);
  if (!streak?.holder_name || n < 1) return null;
  return n >= 3
    ? `🔥 ${streak.holder_name} est en feu : ${n} mots d’affilée`
    : `${streak.holder_name} : ${n} mot${n > 1 ? 's' : ''} d’affilée`;
}

/**
 * `out` = the façade's answer (`{ enabled, state }`), or null when it could not be read. Returns what the view draws:
 * { tone, status, empty, progress, streak, toFind, found }.
 */
export function wordGameModel(out, now = Date.now()) {
  const st = out?.state;
  if (!st || typeof st.live !== 'boolean')
    return { tone: 'unavailable', status: 'Le Jeu des mots est indisponible pour le moment.', empty: null, progress: null, streak: null, toFind: [], found: [] };
  const toFind = (st.to_find ?? []).map((w) => ({
    id: String(w.id),
    letters: [...String(w.shuffled ?? '')],
    golden: w.golden === true,
    since: since(w.created_at, now),
  }));
  const found = (st.found ?? []).map((w) => ({
    id: String(w.id),
    word: String(w.word ?? ''),
    golden: w.golden === true,
    fast: w.fast === true,
    points: `+${fmt(w.points)} Jetons`,
    by: String(w.found_by ?? ''),
    at: hhmm(w.found_at),
  }));
  const foundCount = Math.max(Number(st.found_count ?? 0), found.length);
  const total = foundCount + toFind.length;
  const enabled = out.enabled !== false && st.enabled !== false;
  const [tone, status] = !st.live
    ? ['off', 'Hors live : les mots tombent dans le chat pendant le stream.']
    : !enabled
      ? ['off', 'Le Jeu des mots est coupé : pas de nouveau mot pour le moment.']
      : st.stopped
        ? ['stopped', 'Plus de nouveau mot pour ce live : les derniers restent à trouver.']
        : ['live', 'En direct : remets les lettres dans l’ordre et écris le mot dans le chat.'];
  return {
    tone,
    status,
    empty: toFind.length ? null : NOTHING_IN_PLAY,
    progress: total ? { found: foundCount, total, pct: Math.round((foundCount / total) * 100) } : null,
    streak: st.live ? streakLine(st.streak) : null,
    toFind,
    found,
  };
}

/** The ids found since the previous read (the view lights them up); none on the first read. */
export function newlyFound(previousIds, found) {
  if (!previousIds) return new Set();
  return new Set(found.filter((w) => !previousIds.has(w.id)).map((w) => w.id));
}
