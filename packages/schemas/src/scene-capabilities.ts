import { z } from 'zod';

// Capacités des scènes OBS (docs/OBS_SCENES.md): what each OBS scene offers, so that a module asks « does the program
// scene allow this effect? » instead of comparing its name with a hard-coded list. Studio keeps the registry (its runtime
// folder) and the streamer edits it (Studio › Scènes OBS). The built-in registry below reproduces EXACTLY the scene lists
// of the native interactions before 09/12/2026 (Creepy, BRB, FX Cam, Couleur Cam): a scene keeps its behaviour as long
// as it keeps its name. A scene absent from the registry gets UNKNOWN_SCENE: nothing is allowed (as before: an unlisted
// name was refused).

export const SCENE_CAPABILITIES = [
  'webcam',
  'capture',
  'alerts',
  'webcamEffects',
  'screenEffects',
  'offGameplay',
] as const;
export type SceneCapability = (typeof SCENE_CAPABILITIES)[number];

export const SCENE_CAPABILITY_LABELS: Record<
  SceneCapability,
  { label: string; hint: string }
> = {
  webcam: {
    label: 'Webcam',
    hint: 'La webcam (« overlay cam shushu ») est dans la scène.',
  },
  capture: {
    label: 'Jeu / écran',
    hint: 'Une capture de jeu ou un partage d’écran occupe la scène (BRB fige l’image « Écran »).',
  },
  alerts: {
    label: 'Alertes',
    hint: 'Informatif : les alertes s’affichent là où leur source OBS est placée ; aucun module ne le lit encore.',
  },
  webcamEffects: {
    label: 'Effets webcam',
    hint: 'FX Cam et Couleur Cam (il faut aussi la webcam).',
  },
  screenEffects: {
    label: 'Effets écran',
    hint: 'Creepy ; BRB (il faut aussi « Jeu / écran »).',
  },
  offGameplay: {
    label: 'Hors gameplay',
    hint: 'Écran d’attente, pause : coupe tous les effets ci-dessus.',
  },
};

export const SceneCaps = z.strictObject({
  webcam: z.boolean(),
  capture: z.boolean(),
  alerts: z.boolean(),
  webcamEffects: z.boolean(),
  screenEffects: z.boolean(),
  offGameplay: z.boolean(),
});
export type SceneCaps = z.infer<typeof SceneCaps>;

export const SceneName = z.string().trim().min(1).max(120);
export const SceneEntry = z.strictObject({
  name: SceneName,
  ...SceneCaps.shape,
});
export type SceneEntry = z.infer<typeof SceneEntry>;

export const MAX_SCENES = 60;
export const SceneRegistry = z
  .array(SceneEntry)
  .max(MAX_SCENES)
  .refine(
    (l) => new Set(l.map((s) => s.name)).size === l.length,
    'duplicate_scene',
  );

/** A scene the registry does not know (new, renamed, utility scene): nothing is allowed. */
export const UNKNOWN_SCENE: SceneCaps = {
  webcam: false,
  capture: false,
  alerts: false,
  webcamEffects: false,
  screenEffects: false,
  offGameplay: false,
};

const caps = (on: SceneCapability[]): SceneCaps =>
  Object.fromEntries(
    SCENE_CAPABILITIES.map((k) => [k, on.includes(k)]),
  ) as SceneCaps;

/** The future Dofus scene (docs/OBS_SCENES.md § 4): inactive as long as OBS has no scene of this name. */
export const DOFUS_SCENE = 'Scène Dofus';

/**
 * The built-in registry: the real scenes of the collection « Twitch Dofus » (09/12/2026) with the capabilities that give
 * back the old lists — Creepy: Fullscreen, Just Chatting, PS5, Dessin; BRB: Dessin, Fullscreen, PS5; FX Cam and
 * Couleur Cam: Dessin, Fullscreen — plus the Dofus scene, declared like Fullscreen (a PC game with the webcam).
 */
export const DEFAULT_SCENES: readonly SceneEntry[] = [
  {
    name: 'Scène Fullscreen',
    ...caps(['webcam', 'capture', 'alerts', 'webcamEffects', 'screenEffects']),
  },
  {
    name: 'Scène Dessin',
    ...caps(['webcam', 'capture', 'alerts', 'webcamEffects', 'screenEffects']),
  },
  // The webcam is there, but SAMMI never allowed the webcam effects on the console scene.
  {
    name: 'Scène PS5',
    ...caps(['webcam', 'capture', 'alerts', 'screenEffects']),
  },
  // Its camera is « Cam », not « overlay cam shushu » (the FX Cam / Couleur Cam filters): no webcam effect.
  { name: 'Just Chatting', ...caps(['webcam', 'alerts', 'screenEffects']) },
  { name: 'Waiting screen', ...caps(['alerts', 'offGameplay']) },
  {
    name: DOFUS_SCENE,
    ...caps(['webcam', 'capture', 'alerts', 'webcamEffects', 'screenEffects']),
  },
];

/** What a module asks the registry. */
export type SceneUse = 'creepy' | 'brb' | 'fxCam' | 'colorCam';
const USES: Record<SceneUse, (c: SceneCaps) => boolean> = {
  creepy: (c) => c.screenEffects,
  brb: (c) => c.screenEffects && c.capture,
  fxCam: (c) => c.webcam && c.webcamEffects,
  colorCam: (c) => c.webcam && c.webcamEffects,
};
export const sceneAllows = (c: SceneCaps, use: SceneUse) =>
  !c.offGameplay && USES[use](c);

/** A scene's capabilities in a registry (exact name, as OBS gives it); unknown → UNKNOWN_SCENE. */
export function sceneCaps(
  registry: readonly SceneEntry[],
  name: string,
): SceneCaps {
  const e = registry.find((s) => s.name === name);
  return e ? caps(SCENE_CAPABILITIES.filter((k) => e[k])) : UNKNOWN_SCENE;
}
