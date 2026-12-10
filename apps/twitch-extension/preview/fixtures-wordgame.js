// Preview — the Jeu des mots (docs/WORD_GAME_EXTENSION.md): a live round in this page's memory, in the Core's shapes
// (apps/core-api/src/word-game/viewer-state.ts), with the Core's OWN reward rules (rules.ts, bundled for the browser):
// the amounts and deadlines the view ticks are the ones the server would send. The realtime path is the real one: the
// view long-polls `/modules/v3/word_game/changes`, and this simulation bumps the version when something happens —
// « DRAGON » is found by Kiwi ~6 s after the page opens (the toast, the card leaves, the history and board follow),
// then a new word falls ~14 s after. Invented pseudonyms; the answers of the words to find never leave this file's
// memory (the projection below sends their shuffle only, like the Core). `?previewWordGame=empty`: every word found
// (« Aucun mot en cours ! »); `=off`: off live.
/* global setTimeout, clearTimeout, location, structuredClone, URLSearchParams */
import {
  comboBonus,
  rewardSteps,
  wordReward,
  FAST_S,
  CAP_S,
} from '../../core-api/src/word-game/rules.ts';

const MODE = new URLSearchParams(location.search).get('previewWordGame');
const T0 = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const ago = (s) => T0 - s * 1000;

/** The words of the live, in the chat's order; `word` stays here (never projected while active). */
const words = [
  {
    id: 'jdm-p1',
    word: 'citrouille',
    shuffled: 'ROUICILTEL',
    golden: false,
    created: ago(35 * 60),
  },
  {
    id: 'jdm-p2',
    word: 'pantoufle',
    shuffled: 'FLUPANTOE',
    golden: false,
    created: ago(22 * 60),
  },
  {
    id: 'jdm-p3',
    word: 'grimoire',
    shuffled: 'MIROIGER',
    golden: true,
    created: ago(3 * 60 + 5),
  },
  {
    id: 'jdm-p4',
    word: 'dragon',
    shuffled: 'RGNAOD',
    golden: false,
    created: ago(9),
  },
];
let finds = [];
const find = (word, by, sAgo, o = {}) => {
  const age = o.age ?? 120;
  const golden = o.golden === true;
  const r = wordReward(word, age, golden);
  return {
    id: `jdm-f-${word}`,
    word,
    shuffled: [...word].reverse().join('').toUpperCase(),
    golden,
    fast: r.fast,
    age_bonus: !r.fast && r.points > wordReward(word, FAST_S, golden).points,
    points: r.points,
    combo: o.combo ?? 0,
    breaker: o.breaker ?? 0,
    found_by: by,
    at: ago(sAgo),
    streak: o.streak ?? 1,
  };
};
finds = [
  find('chateau', 'Kiwi', 90, { age: 12, streak: 3 }),
  find('licorne', 'Kiwi', 240, { age: 400, streak: 2, combo: comboBonus(2) }),
  find('tresor', 'Kiwi', 250, {
    age: 90,
    golden: true,
    streak: 1,
    breaker: 1000,
  }),
  find('volcan', 'Capitaine_Tofu', 17 * 60, { age: 2000, streak: 5 }),
  find('baleine', 'Capitaine_Tofu', 21 * 60, { age: 25, streak: 4 }),
  find('castor', 'Mira', 26 * 60, { age: 700 }),
];
let streak = { holder_name: 'Kiwi', count: 3 };
let version = 1;
const waiting = new Set();
const bump = () => {
  version += 1;
  for (const done of waiting) done();
};

if (MODE) words.length = 0;
// The simulation: a find through the realtime path, then a new word.
if (!MODE)
  setTimeout(() => {
    const w = words.find((x) => x.id === 'jdm-p4');
    if (!w) return;
    words.splice(words.indexOf(w), 1);
    const f = find(w.word, 'Kiwi', 0, {
      age: Math.floor((Date.now() - w.created) / 1000),
      streak: 4,
    });
    f.at = Date.now();
    finds = [f, ...finds];
    streak = { holder_name: 'Kiwi', count: 4 };
    bump();
  }, 6000);
if (!MODE)
  setTimeout(() => {
    words.push({
      id: 'jdm-p5',
      word: 'licorneau',
      shuffled: 'NAULICORE',
      golden: false,
      created: Date.now(),
    });
    bump();
  }, 14_000);

function state() {
  const now = Date.now();
  const best = [...finds].sort((a, b) => b.streak - a.streak || a.at - b.at)[0];
  const per = new Map();
  for (const f of finds) {
    const p = per.get(f.found_by) ?? { name: f.found_by, words: 0, jetons: 0 };
    p.words += 1;
    p.jetons += f.points + f.combo + f.breaker;
    per.set(f.found_by, p);
  }
  const leader =
    [...per.values()].sort(
      (a, b) => b.words - a.words || b.jetons - a.jetons,
    )[0] ?? null;
  if (MODE === 'off')
    return {
      live: false,
      enabled: true,
      stopped: false,
      server_now: iso(now),
      version: 'off',
      to_find: [],
      found: [],
      found_count: 0,
      streak: { holder_name: null, count: 0 },
      best_streak: null,
      leader: null,
    };
  return {
    live: true,
    enabled: true,
    stopped: false,
    server_now: iso(now),
    version: `p${version}`,
    // The shuffle only: the projection never carries `word` for a word to find.
    to_find: words.map((w) => {
      const steps = rewardSteps(w.shuffled, w.golden);
      const age = Math.max(0, Math.floor((now - w.created) / 1000));
      const normal = steps.findLast(([s]) => s <= FAST_S)?.[1] ?? 0;
      const bonus =
        steps.find(([s, p]) => s > FAST_S && p > normal)?.[0] ?? CAP_S;
      return {
        id: w.id,
        shuffled: w.shuffled,
        golden: w.golden,
        created_at: iso(w.created),
        points: steps.findLast(([s]) => s <= age)?.[1] ?? 0,
        steps,
        fast_until: iso(w.created + FAST_S * 1000),
        bonus_at: iso(w.created + bonus * 1000),
        max_at: iso(w.created + CAP_S * 1000),
      };
    }),
    found: finds.map((f) => {
      const { at, ...rest } = f;
      delete rest.streak;
      return { ...rest, found_at: iso(at) };
    }),
    found_count: finds.length,
    streak,
    best_streak: best ? { name: best.found_by, count: best.streak } : null,
    leader,
  };
}

const answer = (body) =>
  Promise.resolve({ ok: true, ...structuredClone(body) });

/** The word game's routes, or null (fake-ebs.js goes on with its other sources). */
export function wordGameCall(method, path, rawPath) {
  if (method !== 'GET') return null;
  if (path === '/modules/v3/word_game/state')
    return answer({
      id: 'word_game',
      label: 'Jeu des mots',
      enabled: true,
      actions: [],
      state: state(),
    });
  if (path === '/modules/v3/word_game/changes') {
    const q = new URLSearchParams(String(rawPath).split('?')[1] ?? '');
    const after = q.get('after');
    const wait = Math.min(Number(q.get('wait_ms')) || 0, 25_000);
    if (after !== `p${version}`) return answer({ version: `p${version}` });
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        waiting.delete(done);
        resolve({ ok: true, version: `p${version}` });
      };
      const timer = setTimeout(done, wait);
      waiting.add(done);
    });
  }
  return null;
}
