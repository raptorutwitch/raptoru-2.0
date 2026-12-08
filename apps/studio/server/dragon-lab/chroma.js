// Dragon Visual Lab — colour treatments (docs/DRAGON_OVERLAY.md § 7.7). A treatment is data only: a palette (the
// dragon's main colour, up to two more, a line colour and a flow colour) and doses. The shader (gl.js `chroma`) lays it
// on the body with the coordinate along the dragon (0 at the eye, 1 at the tail). Pure functions: the page and the
// Node tests share them. The eyes are never recoloured.

/** Shader order of the doses (gl.js uC[]). `attach` is used by the page (length normaliser), not by the shader. */
export const CP = [
  'layout',
  'stops',
  'angle',
  'balance',
  'contrast',
  'scroll',
  'scrollDir',
  'volume',
  'lineMix',
  'irid',
  'iridScale',
  'iridSpeed',
  'organic',
  'orgScale',
  'orgSpeed',
  'flow',
  'flowWidth',
  'flowSpeed',
  'flowDir',
  'flowLight',
  'ripple',
  'rippleCount',
  'rippleSpeed',
  'pulse',
  'pulseSpeed',
  'lineLock',
  'depth',
  'sat',
  'wave',
  'waveCount',
  'waveWidth',
  'waveSoft',
  'waveSpeed',
  'waveDir',
  'waveTint',
  'waveWarp',
  'waveLayers',
  'waveContrast',
  'debug',
];

const SENS = [
  [0, 'Tête → queue'],
  [1, 'Queue → tête'],
  [2, 'Aller-retour'],
];
/**
 * Every dose: label, family, range or choices (`opts`: [value, label]). `tier` says who could set it later: `pc` a
 * channel-point reward (main colour only), `ext` the Twitch extension (advanced), `lab` the Lab only.
 */
export const CHROMA_PARAMS = {
  layout: {
    label: 'Répartition',
    fam: 'Couleurs',
    opts: [
      [0, 'Unie'],
      [1, 'En biais'],
      [2, 'Le long du corps'],
    ],
    tier: 'ext',
  },
  stops: {
    label: 'Nombre de couleurs',
    fam: 'Couleurs',
    opts: [
      [1, '1'],
      [2, '2'],
      [3, '3'],
    ],
    tier: 'ext',
  },
  angle: {
    label: 'Angle (en biais)',
    fam: 'Couleurs',
    min: -180,
    max: 180,
    step: 1,
    unit: '°',
    tier: 'ext',
  },
  balance: {
    label: 'Place de la couleur du milieu',
    fam: 'Couleurs',
    min: 0.15,
    max: 0.85,
    step: 0.01,
    tier: 'ext',
  },
  contrast: {
    label: 'Netteté des passages',
    fam: 'Couleurs',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  attach: {
    label: 'Attache au corps (0 partie visible · 1 longueur fixe)',
    fam: 'Couleurs',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'lab',
  },
  scroll: {
    label: 'Circulation du dégradé',
    fam: 'Couleurs',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  scrollDir: { label: 'Sens', fam: 'Couleurs', opts: SENS, tier: 'ext' },
  // Inside the body (08/12 eve): deeper colours, then colour waves as a moving mask along the body.
  depth: {
    label: 'Profondeur des couleurs (cœur coloré, moins blanchi)',
    fam: 'Intérieur',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  sat: {
    label: 'Saturation',
    fam: 'Intérieur',
    min: 0,
    max: 2,
    step: 0.01,
    tier: 'ext',
  },
  wave: {
    label: 'Intensité',
    fam: 'Vagues de couleur',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  waveTint: {
    label: 'Couleur des vagues',
    fam: 'Vagues de couleur',
    opts: [
      [0, 'Couleur du flux'],
      [1, 'Couleur 2'],
      [2, 'Couleurs 2 et 3'],
      [3, 'Spectre'],
    ],
    tier: 'ext',
  },
  waveCount: {
    label: 'Fréquence (vagues sur le corps)',
    fam: 'Vagues de couleur',
    min: 0.3,
    max: 4,
    step: 0.01,
    tier: 'ext',
  },
  waveWidth: {
    label: 'Largeur',
    fam: 'Vagues de couleur',
    min: 0.1,
    max: 0.95,
    step: 0.01,
    tier: 'ext',
  },
  waveSoft: {
    label: 'Douceur',
    fam: 'Vagues de couleur',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  waveSpeed: {
    label: 'Vitesse',
    fam: 'Vagues de couleur',
    min: 0,
    max: 2,
    step: 0.01,
    tier: 'ext',
  },
  waveDir: { label: 'Sens', fam: 'Vagues de couleur', opts: SENS, tier: 'ext' },
  waveContrast: {
    label: 'Contraste intérieur (crêtes claires, creux sombres et saturés)',
    fam: 'Vagues de couleur',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  waveLayers: {
    label: 'Nappes en profondeur',
    fam: 'Vagues de couleur',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  waveWarp: {
    label: 'Front organique',
    fam: 'Vagues de couleur',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'lab',
  },
  volume: {
    label: 'Volume (cœur clair, bords saturés)',
    fam: 'Volume',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  lineLock: {
    label: 'Trait et halo',
    fam: 'Trait',
    opts: [
      [0, 'Suivent le corps'],
      [1, 'Couleur unie du trait'],
    ],
    tier: 'ext',
  },
  lineMix: {
    label: 'Teinte propre du trait',
    fam: 'Trait',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  irid: {
    label: 'Reflets irisés',
    fam: 'Reflets',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  iridScale: {
    label: 'Finesse',
    fam: 'Reflets',
    min: 0.3,
    max: 3,
    step: 0.01,
    tier: 'lab',
  },
  iridSpeed: {
    label: 'Vitesse',
    fam: 'Reflets',
    min: 0,
    max: 2,
    step: 0.01,
    tier: 'lab',
  },
  organic: {
    label: 'Variations organiques',
    fam: 'Organique',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  orgScale: {
    label: 'Taille',
    fam: 'Organique',
    min: 0.3,
    max: 3,
    step: 0.01,
    tier: 'lab',
  },
  orgSpeed: {
    label: 'Vitesse',
    fam: 'Organique',
    min: 0,
    max: 2,
    step: 0.01,
    tier: 'lab',
  },
  flow: {
    label: 'Flux le long du corps',
    fam: 'Flux',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  flowWidth: {
    label: 'Longueur',
    fam: 'Flux',
    min: 0.04,
    max: 0.5,
    step: 0.01,
    tier: 'lab',
  },
  flowSpeed: {
    label: 'Vitesse',
    fam: 'Flux',
    min: 0.1,
    max: 3,
    step: 0.01,
    tier: 'ext',
  },
  flowDir: { label: 'Sens', fam: 'Flux', opts: SENS, tier: 'ext' },
  flowLight: {
    label: 'Nature',
    fam: 'Flux',
    opts: [
      [0, 'Couleur du flux'],
      [1, 'Lumière blanche'],
    ],
    tier: 'ext',
  },
  ripple: {
    label: 'Ondulations lumineuses',
    fam: 'Ondulations',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  rippleCount: {
    label: 'Nombre d’ondes',
    fam: 'Ondulations',
    min: 1,
    max: 10,
    step: 1,
    tier: 'lab',
  },
  rippleSpeed: {
    label: 'Vitesse',
    fam: 'Ondulations',
    min: 0,
    max: 2,
    step: 0.01,
    tier: 'lab',
  },
  pulse: {
    label: 'Pulsation',
    fam: 'Pulsation',
    min: 0,
    max: 1,
    step: 0.01,
    tier: 'ext',
  },
  pulseSpeed: {
    label: 'Vitesse',
    fam: 'Pulsation',
    min: 0.2,
    max: 3,
    step: 0.01,
    tier: 'lab',
  },
};

/** The palette slots: `c1` null = the dragon's main colour (header); the others are relative to c1 unless fixed. */
export const SLOTS = [
  ['c1', 'Couleur principale'],
  ['c2', 'Couleur 2'],
  ['c3', 'Couleur 3'],
  ['line', 'Couleur du trait (et du halo si trait uni)'],
  ['flow', 'Couleur du flux'],
];

const CB = {
  layout: 0,
  stops: 1,
  angle: 35,
  balance: 0.5,
  contrast: 0.2,
  attach: 0.5,
  scroll: 0,
  scrollDir: 0,
  volume: 0,
  lineMix: 0,
  irid: 0,
  iridScale: 1,
  iridSpeed: 0.5,
  organic: 0,
  orgScale: 1,
  orgSpeed: 0.5,
  flow: 0,
  flowWidth: 0.14,
  flowSpeed: 1,
  flowDir: 0,
  flowLight: 1,
  ripple: 0,
  rippleCount: 4,
  rippleSpeed: 0.6,
  pulse: 0,
  pulseSpeed: 1,
  lineLock: 0,
  depth: 0,
  sat: 1,
  wave: 0,
  waveCount: 1.2,
  waveWidth: 0.5,
  waveSoft: 0.8,
  waveSpeed: 0.5,
  waveDir: 0,
  waveTint: 2,
  waveWarp: 0.4,
  waveLayers: 0,
  waveContrast: 0,
  debug: 0,
};
// Harmonies relative to the main colour (OKLCh offsets: h in degrees, l in lightness, c a chroma factor).
const HC = {
  c1: null,
  c2: { h: 60, l: -0.04, c: 1.4 },
  c3: { h: 140, l: -0.06, c: 1.5 },
  line: { h: 180, l: 0.12, c: 0.6 },
  flow: { l: 0.12, c: 1.1 },
};
const ch = (id, name, idea, p = {}, colors = {}) => ({
  id,
  name,
  idea,
  colors: { ...HC, ...colors },
  params: { ...CB, ...p },
});

/** The colour proposals (each one on top of the chosen render, F1 by default). */
export const CHROMAS = [
  ch('C01', 'Unie', 'Ta couleur telle quelle : la référence.'),
  ch(
    'C02',
    'Bicolore en biais',
    'Deux teintes en diagonale sur tout le dragon, fixes (ne suivent pas le corps).',
    { layout: 1, stops: 2, angle: 35 },
    { c2: { h: 70, l: 0.02, c: 1.4 } },
  ),
  ch(
    'C03',
    'Tricolore le long du corps',
    'Tête, corps, queue : trois teintes posées sur le corps, qui le suivent pendant la rotation.',
    { layout: 2, stops: 3, balance: 0.45 },
  ),
  ch(
    'C04',
    'Volume',
    'Une seule teinte : cœur plus clair et doux, bords plus profonds et saturés.',
    { volume: 1 },
  ),
  ch(
    'C05',
    'Trait et aplat différenciés',
    'Le trait prend sa propre teinte pâle (complémentaire), l’aplat garde la tienne.',
    { lineMix: 0.85, volume: 0.3 },
    { line: { h: 180, l: 0.04, c: 1.3 } },
  ),
  ch(
    'C06',
    'Reflets irisés',
    'Reflets de bulle de savon sur les bords, qui glissent lentement le long du corps.',
    { irid: 0.9, iridScale: 1, iridSpeed: 0.5 },
  ),
  ch(
    'C07',
    'Aurore organique',
    'Variations lentes de teinte et de lumière, comme une aurore, attachées au corps.',
    { organic: 0.85, orgScale: 1, orgSpeed: 0.6, layout: 2, stops: 2 },
    { c2: { h: 40, c: 1.3 } },
  ),
  ch(
    'C08',
    'Flux de lumière',
    'Une lumière parcourt le corps de la tête à la queue, en boucle ; le halo s’allume à son passage.',
    { flow: 0.85, flowLight: 1, flowDir: 0, flowWidth: 0.12, flowSpeed: 0.9 },
  ),
  ch(
    'C09',
    'Aller-retour coloré',
    'Une seconde couleur voyage de la tête à la queue, puis revient.',
    { flow: 0.95, flowLight: 0, flowDir: 2, flowWidth: 0.2, flowSpeed: 0.8 },
    { flow: { h: 150, l: 0.05, c: 1.2 } },
  ),
  ch(
    'C10',
    'Ondulations',
    'Des ondes de lumière courent le long du corps et épousent ses courbes.',
    { ripple: 0.8, rippleCount: 4, rippleSpeed: 0.7 },
  ),
  ch(
    'C11',
    'Pulsation',
    'Respiration lente de la lumière (halo, lueurs), sans changer le dessin.',
    { pulse: 0.75, pulseSpeed: 1 },
  ),
  ch(
    'C12',
    'Dégradé qui circule',
    'Trois teintes le long du corps qui coulent de la tête vers la queue, sans fin.',
    { layout: 2, stops: 3, scroll: 0.45, scrollDir: 0, contrast: 0.1 },
  ),
  ch(
    'C13',
    'Spectre irisé (ma proposition)',
    'Ta DA fantôme : volume doux, reflets irisés discrets aux bords, ondes légères, une lumière qui passe de temps en temps.',
    {
      volume: 0.45,
      irid: 0.35,
      iridSpeed: 0.35,
      ripple: 0.22,
      rippleCount: 3,
      rippleSpeed: 0.45,
      flow: 0.45,
      flowLight: 1,
      flowWidth: 0.1,
      flowSpeed: 0.55,
      pulse: 0.2,
    },
  ),
  ch(
    'C14',
    'Braise (palette fixe)',
    'Palette chaude fixe (ne suit pas ta couleur) : or à la tête, braise, pourpre à la queue ; flammes organiques.',
    {
      layout: 2,
      stops: 3,
      balance: 0.4,
      organic: 0.5,
      orgSpeed: 0.9,
      ripple: 0.25,
      rippleCount: 5,
      rippleSpeed: 1,
    },
    {
      c1: '#ffd46b',
      c2: '#ff6a3d',
      c3: '#b8325a',
      line: '#fff1c4',
      flow: '#fff3b0',
    },
  ),
  // Inside the body (08/12 eve, his request): a uniform white line whose halo takes the line's colour, deeper colours
  // over the whole inside, colour waves sliding along the body as a moving mask (the texture and shading stay).
  ...[
    [
      'C15',
      'Vagues larges',
      'De larges vagues douces de la couleur du flux glissent de la tête vers la queue et se fondent dans ta couleur.',
      {
        wave: 0.85,
        waveTint: 0,
        waveCount: 1.1,
        waveWidth: 0.5,
        waveSoft: 0.95,
        waveSpeed: 0.55,
        waveContrast: 0.2,
      },
      { flow: { h: 75, l: -0.04, c: 1.5 } },
    ],
    [
      'C16',
      'Dégradé organique continu',
      'Trois teintes qui se succèdent sans fin le long du corps, front ondulant, sans bord net : un dégradé vivant.',
      {
        wave: 0.95,
        waveTint: 2,
        waveCount: 0.8,
        waveWidth: 0.9,
        waveSoft: 1,
        waveSpeed: 0.4,
        waveWarp: 0.85,
        waveContrast: 0.15,
        layout: 2,
        stops: 2,
        contrast: 0,
      },
    ],
    [
      'C17',
      'Flux bicolore',
      'Ta couleur et la couleur 2 : des vagues nettes mais fondues qui vont de la tête à la queue et reviennent.',
      {
        wave: 0.9,
        waveTint: 1,
        waveCount: 2,
        waveWidth: 0.45,
        waveSoft: 0.55,
        waveSpeed: 0.6,
        waveDir: 2,
        waveContrast: 0.3,
      },
    ],
    [
      'C18',
      'Flux spectral tricolore',
      'Dégradé tricolore le long du corps ; par-dessus, des vagues dont la teinte tourne à chaque passage.',
      {
        layout: 2,
        stops: 3,
        contrast: 0.05,
        wave: 0.7,
        waveTint: 3,
        waveCount: 1.6,
        waveWidth: 0.5,
        waveSoft: 0.7,
        waveSpeed: 0.5,
        sat: 1.4,
      },
    ],
    [
      'C19',
      'Nappes profondes',
      'Deux nappes : en surface des vagues de la couleur 2, au cœur une nappe plus lente, plus sombre, de la couleur 3. Impression de profondeur.',
      {
        wave: 0.9,
        waveTint: 1,
        waveCount: 1.4,
        waveWidth: 0.55,
        waveSoft: 0.8,
        waveSpeed: 0.45,
        waveLayers: 0.85,
        waveContrast: 0.35,
        depth: 0.85,
      },
    ],
    [
      'C20',
      'Circulation lumineuse',
      'Une lumière colorée circule ; entre deux passages, le corps redevient plus sombre et plus saturé.',
      {
        wave: 0.8,
        waveTint: 0,
        waveCount: 1.8,
        waveWidth: 0.35,
        waveSoft: 0.6,
        waveSpeed: 0.7,
        waveContrast: 0.8,
        sat: 1.45,
      },
      { flow: { h: 25, l: 0.08, c: 0.9 } },
    ],
    [
      'C21',
      'Marée aller-retour',
      'Une seule grande vague de couleurs 2 et 3 qui remonte jusqu’à la tête puis redescend vers la queue.',
      {
        wave: 0.95,
        waveTint: 2,
        waveCount: 0.6,
        waveWidth: 0.6,
        waveSoft: 1,
        waveSpeed: 0.45,
        waveDir: 2,
        waveLayers: 0.4,
        waveContrast: 0.25,
      },
    ],
    [
      'C22',
      'Spectre profond (ma proposition)',
      'Ta DA fantôme, intérieur riche : dégradé doux le long du corps, vagues de couleurs 2 et 3 en deux nappes, creux un peu plus sombres. Trait et halo blancs.',
      {
        layout: 2,
        stops: 2,
        contrast: 0.1,
        volume: 0.3,
        wave: 0.85,
        waveTint: 2,
        waveCount: 1.3,
        waveWidth: 0.55,
        waveSoft: 0.85,
        waveSpeed: 0.45,
        waveWarp: 0.5,
        waveLayers: 0.55,
        waveContrast: 0.4,
        sat: 1.3,
      },
    ],
  ].map(([id, name, idea, p, colors = {}]) => ({
    ...ch(
      id,
      name,
      idea,
      { lineLock: 1, depth: 0.75, sat: 1.25, attach: 0.25, ...p },
      {
        c2: { h: 55, l: -0.06, c: 1.5 },
        c3: { h: 125, l: -0.1, c: 1.6 },
        line: '#ffffff',
        flow: { h: 60, l: 0.02, c: 1.4 },
        ...colors,
      },
    ),
    set: 'int',
  })),
  ch(
    'C00',
    'Repère du corps (contrôle)',
    'Diagnostic : la coordonnée le long du corps, une teinte de la tête (0) à la queue (1), une ligne tous les 10 %.',
    { debug: 1, layout: 2 },
  ),
];

// --- OKLab (same approximations as the shader: sRGB ≈ gamma 2.2) --------------------------------------------------
const lin = (c) => Math.max(0, c) ** 2.2;
const enc = (c) => Math.max(0, c) ** (1 / 2.2);
export function oklab([r, g, b]) {
  const [R, G, B] = [r, g, b].map(lin);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
export function rgbOf([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => Math.min(1, enc(c)));
}
export const hexRgb = (h) =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
export const rgbHex = (c) =>
  `#${c
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** One palette slot as RGB: the main colour (null), a fixed hex, or an OKLCh offset from the main colour. */
export function slotRgb(spec, main) {
  if (spec == null) return main;
  if (typeof spec === 'string') return hexRgb(spec);
  const [L, a, b] = oklab(main);
  const C = Math.hypot(a, b) * (spec.c ?? 1);
  const h = Math.atan2(b, a) + ((spec.h ?? 0) * Math.PI) / 180;
  return rgbOf([
    Math.min(1, Math.max(0, L + (spec.l ?? 0))),
    C * Math.cos(h),
    C * Math.sin(h),
  ]);
}

/**
 * A treatment as the shader takes it: the 5 palette slots in OKLab (c1, c2, c3, line, flow), the doses in CP order,
 * and c1 in RGB (the frame's « couleur du dragon »). `main` is the header colour (RGB 0…1).
 */
export function packChroma(t, main) {
  // The other slots are relative to c1 (the main colour, or the treatment's own fixed c1).
  const c1 = slotRgb(t.colors?.c1 ?? null, main);
  const rgb = SLOTS.map(([k], i) =>
    i ? slotRgb(t.colors?.[k] ?? null, c1) : c1,
  );
  return {
    lab: rgb.flatMap(oklab),
    c: CP.map((k) => t.params?.[k] ?? CB[k] ?? 0),
    c1: rgb[0],
    rgb,
  };
}

/** Does the treatment move on its own (the page then redraws between frames)? */
export const chromaLive = (p = {}) =>
  p.scroll > 0 ||
  (p.irid > 0 && p.iridSpeed > 0) ||
  (p.organic > 0 && p.orgSpeed > 0) ||
  p.flow > 0 ||
  (p.ripple > 0 && p.rippleSpeed > 0) ||
  p.pulse > 0 ||
  (p.wave > 0 && (p.waveSpeed > 0 || p.waveWarp > 0));

/** The length that maps to 1 along the body: this frame's neighbourhood (`win`) or the dragon's fixed length. */
export const bodyLength = (win, fixed, attach) =>
  Math.max(1, win + (fixed - win) * Math.min(1, Math.max(0, attach)));
