import { z } from 'zod';

// Dragon Overlay — the colours of the channel-points reward « Couleur Dragon » (docs/DRAGON_OVERLAY.md § 11.4): the
// viewer writes a name, the dragon, its line (and halo) and the webcam frame take that palette. The extension offers
// the free choice (Jetons); the reward stays this short list.
//
// Since 09/12 (v2): ten official palettes, each a whole combination, editable in Studio and kept by the Core (module
// `dragon`, state `palettes`): the values below are their defaults. Six follow the primordial Dofus and their dragons
// (Aerafal → Émeraude, Aguabrial → Turquoise, Ignemikal → Pourpre, Dardondakal → Ivoire, Grougalorasalar → Ébène,
// Terrakourial → Ocre); Cosmos, Aurore, Fantôme keep their spirit; Glace is a cold sky blue.

const HEX = /^#[0-9a-f]{6}$/;
const Hex = z.string().regex(HEX);
const Mode = z.enum(['solid', 'gradient']);

/** A whole combination, as Studio applies it (the same shape as a preset or an extension purchase). */
export const DragonPaletteValues = z.strictObject({
  color1: Hex,
  color2: Hex,
  mode: Mode,
  line: Hex,
  frame1: Hex,
  frame2: Hex,
  frameMode: Mode,
});
export type DragonPaletteValues = z.infer<typeof DragonPaletteValues>;

/** An official palette: stable id, its name (what viewers write), other names, and its values. */
export interface DragonPaletteDef extends DragonPaletteValues {
  name: string;
  label: string;
  aliases: string[];
}

export const DRAGON_PALETTES: readonly DragonPaletteDef[] = [
  {
    name: 'emeraude',
    label: 'Émeraude',
    aliases: ['emerald', 'aerafal'],
    color1: '#3ee07f',
    color2: '#0f7a4c',
    mode: 'gradient',
    line: '#d8ffe6',
    frame1: '#7dffb2',
    frame2: '#f2d572',
    frameMode: 'gradient',
  },
  {
    name: 'turquoise',
    label: 'Turquoise',
    aliases: ['cyan', 'aguabrial'],
    color1: '#43f0e2',
    color2: '#1786b8',
    mode: 'gradient',
    line: '#e0fffb',
    frame1: '#43f0e2',
    frame2: '#43f0e2',
    frameMode: 'solid',
  },
  {
    name: 'pourpre',
    label: 'Pourpre',
    aliases: ['crimson', 'ignemikal'],
    color1: '#ff4a3d',
    color2: '#8e0f3e',
    mode: 'gradient',
    line: '#ffd08a',
    frame1: '#ff7a2e',
    frame2: '#b0103e',
    frameMode: 'gradient',
  },
  {
    name: 'ivoire',
    label: 'Ivoire',
    aliases: ['ivory', 'dardondakal'],
    color1: '#fff4dc',
    color2: '#cdb68a',
    mode: 'gradient',
    line: '#ffcf6b',
    frame1: '#e8d5a8',
    frame2: '#8c6f45',
    frameMode: 'gradient',
  },
  {
    name: 'ebene',
    label: 'Ébène',
    aliases: ['ebony', 'noir', 'black', 'grougalorasalar'],
    color1: '#3b3450',
    color2: '#121019',
    mode: 'gradient',
    line: '#a98bff',
    frame1: '#7a5cff',
    frame2: '#2b1f4d',
    frameMode: 'gradient',
  },
  {
    name: 'ocre',
    label: 'Ocre',
    aliases: ['ochre', 'ocher', 'terrakourial'],
    color1: '#f0a640',
    color2: '#8a4b17',
    mode: 'gradient',
    line: '#ffe3a3',
    frame1: '#c06a22',
    frame2: '#c06a22',
    frameMode: 'solid',
  },
  {
    name: 'cosmos',
    label: 'Cosmos',
    aliases: ['cosmique', 'galaxie', 'espace'],
    color1: '#3168f4',
    color2: '#e83bc4',
    mode: 'gradient',
    line: '#ffd8f6',
    frame1: '#e83bc4',
    frame2: '#3168f4',
    frameMode: 'gradient',
  },
  {
    name: 'aurore',
    label: 'Aurore',
    aliases: ['aurora', 'aurore boreale'],
    color1: '#39d4ae',
    color2: '#854dff',
    mode: 'gradient',
    line: '#dafff1',
    frame1: '#39d4ae',
    frame2: '#854dff',
    frameMode: 'gradient',
  },
  {
    name: 'fantome',
    label: 'Fantôme',
    aliases: ['ghost'],
    color1: '#ffffff',
    color2: '#a9b7d4',
    mode: 'gradient',
    line: '#a9c4ff',
    frame1: '#dfe6f5',
    frame2: '#7a88b0',
    frameMode: 'gradient',
  },
  {
    name: 'glace',
    label: 'Glace',
    aliases: ['ice', 'givre', 'glacial'],
    color1: '#9adcff',
    color2: '#2f8de8',
    mode: 'gradient',
    line: '#dff4ff',
    frame1: '#6cc8ff',
    frame2: '#2f6fe0',
    frameMode: 'gradient',
  },
];

/** The simple colours recognised since 08/12 (white line, the frame in the dragon's colours), not editable. */
export const DRAGON_SIMPLE = [
  { name: 'rouge', label: 'Rouge', color1: '#ff3b3b', color2: '#ff9a5c' },
  { name: 'orange', label: 'Orange', color1: '#ff8a1f', color2: '#ffd166' },
  { name: 'jaune', label: 'Jaune', color1: '#ffe14a', color2: '#fff3b0' },
  { name: 'vert', label: 'Vert', color1: '#3ddc84', color2: '#b8f5a0' },
  { name: 'bleu', label: 'Bleu', color1: '#3f7bff', color2: '#7dd3ff' },
  { name: 'violet', label: 'Violet', color1: '#8b5cf6', color2: '#db93ff' },
  { name: 'rose', label: 'Rose', color1: '#ff5fa8', color2: '#ffc1e3' },
  { name: 'blanc', label: 'Blanc', color1: '#ffffff', color2: '#cfe8ff' },
  // The stream's own look (Studio's default): turquoise to mauve.
  { name: 'raptoru', label: 'Raptoru', color1: '#7dede3', color2: '#db93ff' },
] as const;

/**
 * The palettes before 09/12 (v1) → their closest v2 palette or colour. Their ids stay valid (old redemptions and rules
 * keep parsing) and viewers may still write them. Simple « turquoise » is now the Turquoise palette (same id).
 */
export const DRAGON_LEGACY: Readonly<Record<string, string>> = {
  enfer: 'pourpre',
  spectre: 'aurore',
  poison: 'emeraude',
  or: 'ocre',
  sakura: 'rose',
  ocean: 'turquoise',
};

/** The colours a viewer can get: the ten palettes and the simple colours (the v1 names lead to them). */
export const DRAGON_COLORS = [
  ...DRAGON_PALETTES.map((p) => ({ name: p.name, label: p.label })),
  ...DRAGON_SIMPLE.map((c) => ({ name: c.name, label: c.label })),
];

/** Every colour id: the ten palettes, the simple colours, the v1 names (old redemptions keep parsing). */
export const DragonColorId = z.enum([
  ...DRAGON_PALETTES.map((p) => p.name),
  ...DRAGON_SIMPLE.map((c) => c.name),
  ...Object.keys(DRAGON_LEGACY),
] as [string, ...string[]]);
export type DragonColorId = z.infer<typeof DragonColorId>;

/** « Aléatoire » and its synonyms: one of the ten palettes at random. */
export const DRAGON_RANDOM: readonly string[] = [
  'aleatoire',
  'random',
  'hasard',
  'au hasard',
  'surprise',
];

/**
 * Fixed other names (normalized: lower case, no accent, no punctuation) → a colour id. The v1 names and their aliases
 * lead to their v2 palette (DRAGON_LEGACY); the editable names and aliases of the palettes are checked first.
 */
export const DRAGON_ALIASES: Readonly<Record<string, string>> = {
  // v1 palettes and what viewers wrote for them.
  ...DRAGON_LEGACY,
  enfers: 'pourpre',
  hell: 'pourpre',
  inferno: 'pourpre',
  feu: 'pourpre',
  fire: 'pourpre',
  spectres: 'aurore',
  spectral: 'aurore',
  specter: 'aurore',
  toxique: 'emeraude',
  toxic: 'emeraude',
  gold: 'ocre',
  golden: 'ocre',
  dore: 'ocre',
  doree: 'ocre',
  cerisier: 'rose',
  cherry: 'rose',
  'cherry blossom': 'rose',
  oceans: 'turquoise',
  mer: 'turquoise',
  sea: 'turquoise',
  // Palettes: plurals and English.
  emeraudes: 'emeraude',
  turquoises: 'turquoise',
  pourpres: 'pourpre',
  ivoires: 'ivoire',
  ebenes: 'ebene',
  ocres: 'ocre',
  glaces: 'glace',
  cosmic: 'cosmos',
  galaxy: 'cosmos',
  space: 'cosmos',
  aura: 'aurore',
  aurores: 'aurore',
  fantomes: 'fantome',
  // Simple colours: plural, feminine, English.
  rouges: 'rouge',
  red: 'rouge',
  oranges: 'orange',
  jaunes: 'jaune',
  yellow: 'jaune',
  verte: 'vert',
  verts: 'vert',
  vertes: 'vert',
  green: 'vert',
  bleue: 'bleu',
  bleus: 'bleu',
  bleues: 'bleu',
  blue: 'bleu',
  violette: 'violet',
  violets: 'violet',
  violettes: 'violet',
  purple: 'violet',
  mauve: 'violet',
  roses: 'rose',
  pink: 'rose',
  blanche: 'blanc',
  blancs: 'blanc',
  blanches: 'blanc',
  white: 'blanc',
};

/** Words around the name that change nothing (« le bleu », « couleur glace stp »). */
const FILLER = new Set([
  'le',
  'la',
  'les',
  'l',
  'un',
  'une',
  'du',
  'de',
  'des',
  'en',
  'couleur',
  'color',
  'colour',
  'dragon',
  'palette',
  'mode',
  'stp',
  'svp',
  'please',
  'pls',
]);

/** Lower case, no accent, no punctuation, single spaces. */
export const normalizeDragonName = (text: string | null | undefined) =>
  (text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const simpleValues = (c: {
  color1: string;
  color2: string;
}): DragonPaletteValues => ({
  color1: c.color1,
  color2: c.color2,
  mode: 'gradient',
  line: '#ffffff',
  frame1: c.color1,
  frame2: c.color2,
  frameMode: 'gradient',
});
const valuesOf = (p: DragonPaletteValues): DragonPaletteValues => ({
  color1: p.color1,
  color2: p.color2,
  mode: p.mode,
  line: p.line,
  frame1: p.frame1,
  frame2: p.frame2,
  frameMode: p.frameMode,
});

/**
 * The viewer's text → the palette to apply (id and whole values), or null. Case, accents, punctuation, extra spaces and
 * filler words ignored. Looked up: the palettes' CURRENT names and aliases (`palettes`, edited in Studio), then the
 * fixed aliases (v1 names included), then the simple colours; « aléatoire »: one of the palettes at random.
 */
export function resolveDragonPalette(
  text: string | null | undefined,
  palettes: readonly DragonPaletteDef[] = DRAGON_PALETTES,
  random: () => number = Math.random,
): { id: DragonColorId; palette: DragonPaletteValues } | null {
  const of = (id: string) => {
    const p = palettes.find((x) => x.name === id);
    if (p) return { id: p.name, palette: valuesOf(p) };
    const s = DRAGON_SIMPLE.find((x) => x.name === id);
    return s ? { id: s.name, palette: simpleValues(s) } : null;
  };
  const lookup = (n: string) => {
    if (!n) return null;
    if (DRAGON_RANDOM.includes(n)) {
      const p =
        palettes[
          Math.min(palettes.length - 1, Math.floor(random() * palettes.length))
        ]!;
      return { id: p.name, palette: valuesOf(p) };
    }
    const own = palettes.find(
      (p) =>
        normalizeDragonName(p.label) === n ||
        p.aliases.some((a) => normalizeDragonName(a) === n),
    );
    if (own) return { id: own.name, palette: valuesOf(own) };
    return of(DRAGON_ALIASES[n] ?? n);
  };
  const name = normalizeDragonName(text);
  return (
    lookup(name) ??
    lookup(
      name
        .split(' ')
        .filter((w) => !FILLER.has(w))
        .join(' '),
    )
  );
}

/** The viewer's text → a colour id with the default palettes (see resolveDragonPalette), or null. */
export function resolveDragonColor(
  text: string | null | undefined,
  random: () => number = Math.random,
): DragonColorId | null {
  return resolveDragonPalette(text, DRAGON_PALETTES, random)?.id ?? null;
}

/** A colour id's default whole combination (a v1 id: its v2 palette). */
export function dragonColorPalette(name: DragonColorId): DragonPaletteValues {
  const id = DRAGON_LEGACY[name] ?? name;
  const p = DRAGON_PALETTES.find((x) => x.name === id);
  if (p) return valuesOf(p);
  return simpleValues(DRAGON_SIMPLE.find((x) => x.name === id)!);
}

/** Names no palette may take: the simple colours (and their fixed aliases) and « aléatoire ». */
const RESERVED = new Set([
  ...DRAGON_RANDOM,
  ...DRAGON_SIMPLE.map((c) => c.name),
  ...Object.entries(DRAGON_ALIASES)
    .filter(([, v]) => DRAGON_SIMPLE.some((c) => c.name === v))
    .map(([k]) => k),
]);

/**
 * The ten palettes as Studio sends them, checked: each official id once (official order), a name of 1 to 24
 * characters, at most 8 other names, hex colours, modes. Names and other names, normalized, are unique across the
 * palettes and never a simple colour or « aléatoire ». Returns the cleaned list, or a French reason.
 */
export function cleanDragonPalettes(
  v: unknown,
): { palettes: DragonPaletteDef[] } | { error: string } {
  if (!Array.isArray(v) || v.length !== DRAGON_PALETTES.length)
    return { error: `Il faut les ${DRAGON_PALETTES.length} palettes.` };
  const out: DragonPaletteDef[] = [];
  const seen = new Map<string, string>();
  for (const d of DRAGON_PALETTES) {
    const r = v.find(
      (x) =>
        !!x &&
        typeof x === 'object' &&
        (x as { name?: unknown }).name === d.name,
    ) as Record<string, unknown> | undefined;
    if (!r) return { error: `Palette « ${d.label} » manquante.` };
    const values = DragonPaletteValues.safeParse({
      color1: r.color1,
      color2: r.color2,
      mode: r.mode,
      line: r.line,
      frame1: r.frame1,
      frame2: r.frame2,
      frameMode: r.frameMode,
    });
    if (!values.success)
      return { error: `Couleurs invalides dans « ${d.label} ».` };
    const label = typeof r.label === 'string' ? r.label.trim() : '';
    if (!label || label.length > 24)
      return { error: `Nom de 1 à 24 caractères (« ${d.label} »).` };
    const aliases = Array.isArray(r.aliases)
      ? r.aliases
          .filter((a): a is string => typeof a === 'string')
          .map((a) => a.trim())
          .filter(Boolean)
      : [];
    if (aliases.length > 8 || aliases.some((a) => a.length > 24))
      return {
        error: `8 autres noms au plus, de 24 caractères au plus (« ${label} »).`,
      };
    for (const n of [label, ...aliases]) {
      const k = normalizeDragonName(n);
      if (!k) return { error: `Nom vide dans « ${label} ».` };
      if (RESERVED.has(k))
        return { error: `« ${n} » est réservé (couleur simple ou aléatoire).` };
      const other = seen.get(k);
      if (other && other !== d.name)
        return { error: `« ${n} » est déjà pris par une autre palette.` };
      seen.set(k, d.name);
    }
    out.push({ name: d.name, label, aliases, ...values.data });
  }
  return { palettes: out };
}
