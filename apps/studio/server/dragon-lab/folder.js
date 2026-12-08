// Dragon Overlay — reading the artist's After Effects export folder (docs/DRAGON_OVERLAY.md § 7). READ-ONLY: nothing is
// ever written there. Shared by the Dragon Visual Lab server (scripts/dragon-lab.mjs) and Studio's bake (src/dragon/baked.ts).

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export async function walk(dir, depth = 0) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory() && depth < 3) out.push(...(await walk(p, depth + 1)));
    else if (e.isFile() && /\.png$/i.test(e.name)) out.push(p);
  }
  return out;
}

// Words of a depth-split sequence name that are not the animation's name (`line-arrière-Rotation` → `rotation`).
const ROLE_WORDS = new Set([
  'line',
  'lines',
  'trait',
  'couleur',
  'color',
  'avant',
  'arriere',
  'oeil',
  'yeux',
  'eye',
  'eyes',
  'idle',
]);

/**
 * Every PNG sequence of the folder, by role. The Idle: lines `tete…` / `corps…` / `queue…`, fills `couleur-<part>…`,
 * After Effects composites in sub-folders (the reference). An animation split by depth around the webcam:
 * `line-avant-<nom>`, `couleur-avant-<nom>`, `line-arriere-<nom>`, `couleur-arriere-<nom>` (and optional
 * `oeil-avant-<nom>` / `oeil-arriere-<nom>`). Eyes without a depth in their name (`couleur-yeux`, `yeux-<nom>`,
 * `oeil-idle`…) belong to the animation named in them, else to the one with the same number of frames (or the Idle):
 * the page puts each frame's eyes at the depth of the line around them. Anything else is ignored and listed.
 * `sequences` says, for every sequence of the folder, what it is used for; `errors` lists a layer fed by more than
 * one sequence (it would mix their drawings frame by frame): the page refuses to load then.
 */
export async function scanFolder(SRC) {
  const files = new Map(); // id → absolute path
  const seq = {};
  const anims = {};
  const info = new Map(); // sequence (as named in the folder) → { use, numbers }
  const slots = new Map(); // layer → the sequences feeding it
  const loose = new Map(); // eye sequences without a depth: sequence → { anim, list }, owner decided after the walk
  for (const p of await walk(SRC)) {
    const relRaw = relative(SRC, p).replaceAll(sep, '/');
    const rel = plain(relRaw);
    const name = rel.split('/').pop();
    const m = /^(.*?)_(\d{1,6})\.png$/.exec(name);
    if (!m) continue;
    const base = m[1];
    const seqName = relRaw.replace(/_\d{1,6}\.png$/i, '');
    let target = null;
    let use = null;
    if (rel.includes('/')) {
      const part = /tete/.test(rel)
        ? 'tete'
        : /queue/.test(rel)
          ? 'queue'
          : /corps/.test(rel)
            ? 'corps'
            : null;
      if (part)
        [target, use] = [
          [seq, 'comp', part],
          `Idle · référence After Effects · ${part}`,
        ];
    } else if (/^cadre/.test(base)) {
      // The webcam frame exported from After Effects (one PNG or a loop), drawn by the FRONT source.
      [target, use] = [
        [seq, 'cadre', 'webcam'],
        'Cadre webcam (After Effects) · source AVANT, sous la tête et la queue',
      ];
    } else {
      const role = /yeux|oeil|(^|[-_ ])eyes?([-_ ]|$)/.test(base)
        ? 'eye'
        : /couleur/.test(base)
          ? 'fill'
          : 'line';
      const what = { line: 'trait', fill: 'aplat', eye: 'œil' }[role];
      const depth = /avant/.test(base)
        ? 'avant'
        : /arriere/.test(base)
          ? 'arriere'
          : null;
      const part = /^(?:couleur-)?(tete|corps|queue)/.exec(base)?.[1];
      const named = base
        .split(/[-_ ]+/)
        .filter((t) => t && !ROLE_WORDS.has(t))
        .join('-');
      if (role === 'eye' && !depth) {
        const l = loose.get(seqName) ?? {
          anim: /(^|[-_ ])idle([-_ ]|$)/.test(base) ? 'idle' : named,
          list: [],
        };
        loose.set(seqName, l);
        target = [{ eye: { auto: l.list } }, 'eye', 'auto'];
      } else if (depth) {
        const anim = named || 'animation';
        target = [(anims[anim] ??= {}), role, depth];
        use = `${anim} · ${what} ${depth === 'avant' ? 'AVANT (devant la webcam)' : 'ARRIÈRE (derrière la webcam)'}`;
      } else if (part && role !== 'eye') {
        target = [seq, role, part];
        use = `Idle · ${what} ${part} (${part === 'corps' ? 'ARRIÈRE' : 'AVANT'})`;
      }
    }
    const i = info.get(seqName) ?? {
      name: seqName,
      use: use ?? 'ignoré (ni Idle ni animation avant / arrière)',
      numbers: [],
    };
    info.set(seqName, i);
    i.numbers.push(Number(m[2]));
    if (!target) continue;
    const data = await readFile(p);
    const id = createHash('sha1').update(data).digest('hex').slice(0, 16);
    files.set(id, p);
    const [obj, role, part] = target;
    ((obj[role] ??= {})[part] ??= []).push([Number(m[2]), id]);
    if (use) slots.set(use, (slots.get(use) ?? new Set()).add(seqName));
  }
  // Eyes without a depth: the animation they name, else the only one with as many frames, else the Idle.
  const idleN = seq.line?.tete?.length ?? 0;
  for (const [name, l] of loose) {
    const n = l.list.length;
    const same = Object.keys(anims).filter(
      (a) => (anims[a].line?.avant ?? anims[a].line?.arriere)?.length === n,
    );
    const owner =
      l.anim && l.anim !== 'idle'
        ? anims[l.anim]
          ? l.anim
          : null
        : l.anim === 'idle' || (!same.length && n === idleN)
          ? 'idle'
          : same.length === 1
            ? same[0]
            : null;
    const i = info.get(name);
    if (!owner) {
      i.use = `ignoré : œil sans animation reconnue (${n} frames ; nomme-le ${l.anim ? `d’après une animation du dossier` : `« couleur-yeux-<animation> » ou « couleur-yeux-idle »`})`;
      continue;
    }
    i.use =
      owner === 'idle'
        ? 'Idle · œil (remplace l’œil tiré des composites After Effects)'
        : `${owner} · œil (à chaque frame, à la profondeur du trait qui l’entoure)`;
    slots.set(i.use, (slots.get(i.use) ?? new Set()).add(name));
    if (owner === 'idle') (seq.eye ??= {}).idle = l.list;
    else (anims[owner].eye ??= {}).auto = l.list;
  }
  for (const group of [seq, ...Object.values(anims)])
    for (const role of Object.values(group))
      for (const [k, list] of Object.entries(role))
        role[k] = list.sort((a, b) => a[0] - b[0]).map(([, id]) => id);
  const sequences = [...info.values()]
    .map(({ name, use, numbers }) => {
      numbers.sort((a, b) => a - b);
      const gaps = numbers.filter(
        (n, k) => k && n !== numbers[k - 1] + 1,
      ).length;
      return {
        name,
        use,
        frames: numbers.length,
        first: numbers[0],
        last: numbers.at(-1),
        gaps,
      };
    })
    .sort((a, b) => a.use.localeCompare(b.use));
  const errors = [...slots]
    .filter(([, names]) => names.size > 1)
    .map(
      ([slot, names]) =>
        `« ${slot} » reçoit plusieurs séquences : ${[...names].join(', ')}.`,
    );
  return { manifest: { source: SRC, ...seq, anims, sequences, errors }, files };
}
