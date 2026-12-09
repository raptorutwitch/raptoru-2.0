import { z } from 'zod';

// Dragon Overlay — the colours of the channel-points reward « Couleur Dragon » (docs/DRAGON_OVERLAY.md
// § 11.4): the viewer writes a name, the dragon and the webcam frame take its two colours (animated gradient, white
// line). The extension offers the free choice (Jetons); the reward stays this short list.

// The named palettes (Antoni, 09/12): what the reward's prompt offers. « Aléatoire » picks among them only.
export const DRAGON_PALETTES = [
  { name: 'glace', label: 'Glace', color1: '#ffffff', color2: '#3bafff' },
  { name: 'enfer', label: 'Enfer', color1: '#ffad32', color2: '#d91b32' },
  { name: 'spectre', label: 'Spectre', color1: '#73ffe4', color2: '#a27aff' },
  { name: 'poison', label: 'Poison', color1: '#b2f53b', color2: '#7425b5' },
  { name: 'cosmos', label: 'Cosmos', color1: '#3168f4', color2: '#e83bc4' },
  { name: 'or', label: 'Or', color1: '#fff0ae', color2: '#e3a32f' },
  { name: 'sakura', label: 'Sakura', color1: '#ffffff', color2: '#ff69b4' },
  { name: 'aurore', label: 'Aurore', color1: '#39d4ae', color2: '#854dff' },
  { name: 'ocean', label: 'Océan', color1: '#00b9e8', color2: '#173e9c' },
  { name: 'fantome', label: 'Fantôme', color1: '#ffffff', color2: '#a9b7d4' },
] as const;

// The simple colours recognised since 08/12, kept (« or » is now the palette above).
export const DRAGON_COLORS = [
  ...DRAGON_PALETTES,
  { name: 'rouge', label: 'Rouge', color1: '#ff3b3b', color2: '#ff9a5c' },
  { name: 'orange', label: 'Orange', color1: '#ff8a1f', color2: '#ffd166' },
  { name: 'jaune', label: 'Jaune', color1: '#ffe14a', color2: '#fff3b0' },
  { name: 'vert', label: 'Vert', color1: '#3ddc84', color2: '#b8f5a0' },
  {
    name: 'turquoise',
    label: 'Turquoise',
    color1: '#7dede3',
    color2: '#3fa9f5',
  },
  { name: 'bleu', label: 'Bleu', color1: '#3f7bff', color2: '#7dd3ff' },
  { name: 'violet', label: 'Violet', color1: '#8b5cf6', color2: '#db93ff' },
  { name: 'rose', label: 'Rose', color1: '#ff5fa8', color2: '#ffc1e3' },
  { name: 'blanc', label: 'Blanc', color1: '#ffffff', color2: '#cfe8ff' },
  // The stream's own look (Studio's default): turquoise to mauve.
  { name: 'raptoru', label: 'Raptoru', color1: '#7dede3', color2: '#db93ff' },
] as const;

const RANDOM: readonly string[] = [
  'aleatoire',
  'random',
  'hasard',
  'au hasard',
  'surprise',
];

/**
 * What viewers also write (normalized: lower case, no accent, no punctuation) → a canonical name above. Only existing
 * names: an installed Studio applies a palette by its canonical name (docs/DRAGON_OVERLAY.md § 11.4 lists them).
 */
export const DRAGON_ALIASES: Readonly<Record<string, string>> = {
  // Palettes.
  glaces: 'glace',
  ice: 'glace',
  givre: 'glace',
  enfers: 'enfer',
  hell: 'enfer',
  inferno: 'enfer',
  feu: 'enfer',
  fire: 'enfer',
  spectres: 'spectre',
  spectral: 'spectre',
  specter: 'spectre',
  toxique: 'poison',
  toxic: 'poison',
  cosmique: 'cosmos',
  cosmic: 'cosmos',
  galaxie: 'cosmos',
  galaxy: 'cosmos',
  espace: 'cosmos',
  space: 'cosmos',
  gold: 'or',
  golden: 'or',
  dore: 'or',
  doree: 'or',
  cerisier: 'sakura',
  cherry: 'sakura',
  'cherry blossom': 'sakura',
  aura: 'aurore',
  aurora: 'aurore',
  aurores: 'aurore',
  'aurore boreale': 'aurore',
  oceans: 'ocean',
  mer: 'ocean',
  sea: 'ocean',
  fantomes: 'fantome',
  ghost: 'fantome',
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
  turquoises: 'turquoise',
  cyan: 'turquoise',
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

export const DragonColorId = z.enum(
  DRAGON_COLORS.map((c) => c.name) as [string, ...string[]],
);
export type DragonColorId = z.infer<typeof DragonColorId>;

/** One normalized text → a colour, « random » or null. */
const lookup = (name: string): DragonColorId | 'random' | null =>
  RANDOM.includes(name)
    ? 'random'
    : (DragonColorId.safeParse(DRAGON_ALIASES[name] ?? name).data ?? null);

/**
 * The viewer's text → a colour, or null: case, accents, punctuation, extra spaces and filler words ignored, the aliases
 * above accepted; « aléatoire » (« random », « hasard »…): a palette at random.
 */
export function resolveDragonColor(
  text: string | null | undefined,
  random: () => number = Math.random,
): DragonColorId | null {
  const name = (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const found =
    lookup(name) ??
    lookup(
      name
        .split(' ')
        .filter((w) => !FILLER.has(w))
        .join(' '),
    );
  if (found === 'random')
    return DRAGON_PALETTES[
      Math.min(
        DRAGON_PALETTES.length - 1,
        Math.floor(random() * DRAGON_PALETTES.length),
      )
    ]!.name;
  return found;
}

/** A colour's whole combination, as Studio applies it (the same shape as a preset or an extension purchase). */
export function dragonColorPalette(name: DragonColorId) {
  const c = DRAGON_COLORS.find((x) => x.name === name)!;
  return {
    color1: c.color1,
    color2: c.color2,
    line: '#ffffff',
    mode: 'gradient',
    frame1: c.color1,
    frame2: c.color2,
    frameMode: 'gradient',
  } as const;
}
