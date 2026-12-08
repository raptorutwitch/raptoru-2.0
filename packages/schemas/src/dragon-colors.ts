import { z } from 'zod';

// Dragon Overlay — the colours of the channel-points reward « Changer la couleur du dragon » (docs/DRAGON_OVERLAY.md
// § 11.4): the viewer writes a name, the dragon and the webcam frame take its two colours (animated gradient, white
// line). The extension offers the free choice (Jetons); the reward stays this short list.
export const DRAGON_COLORS = [
  { name: 'rouge', color1: '#ff3b3b', color2: '#ff9a5c' },
  { name: 'orange', color1: '#ff8a1f', color2: '#ffd166' },
  { name: 'jaune', color1: '#ffe14a', color2: '#fff3b0' },
  { name: 'vert', color1: '#3ddc84', color2: '#b8f5a0' },
  { name: 'turquoise', color1: '#7dede3', color2: '#3fa9f5' },
  { name: 'bleu', color1: '#3f7bff', color2: '#7dd3ff' },
  { name: 'violet', color1: '#8b5cf6', color2: '#db93ff' },
  { name: 'rose', color1: '#ff5fa8', color2: '#ffc1e3' },
  { name: 'blanc', color1: '#ffffff', color2: '#cfe8ff' },
  { name: 'or', color1: '#ffc83d', color2: '#fff0a8' },
  // The stream's own look (Studio's default): turquoise to mauve.
  { name: 'raptoru', color1: '#7dede3', color2: '#db93ff' },
] as const;

const RANDOM: readonly string[] = ['aleatoire', 'random'];

export const DragonColorId = z.enum(
  DRAGON_COLORS.map((c) => c.name) as [string, ...string[]],
);
export type DragonColorId = z.infer<typeof DragonColorId>;

/** The viewer's text → a colour, or null (case, accents and extra spaces ignored; « aléatoire »: one at random). */
export function resolveDragonColor(
  text: string | null | undefined,
  random: () => number = Math.random,
): DragonColorId | null {
  const name = (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
  if (RANDOM.includes(name))
    return DRAGON_COLORS[
      Math.min(
        DRAGON_COLORS.length - 1,
        Math.floor(random() * DRAGON_COLORS.length),
      )
    ]!.name;
  return DragonColorId.safeParse(name).data ?? null;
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
