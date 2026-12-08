import type { ModuleDefinition } from './kit.js';
import { coffreMystere } from './coffre-mystere.js';
import { dragon } from './dragon.js';
import { miniGames } from './mini-games.js';
import { objectifSoiree } from './objectif-soiree.js';

// THE list of the modules built on the module host (docs/studio-refonte/architecture/GUIDE_MODULE.md). Adding a module
// = writing its file and adding ONE line here; the main Core and the Lab Core both build their host from this list.
// Historical modules (TTS, Soundboard, Bonk, Tombola…) keep their own wiring until a rework brings them here.

export const MODULES: readonly ModuleDefinition[] = [
  objectifSoiree, // démonstration A (Lab only)
  coffreMystere, // démonstration B (Lab only)
  dragon, // Dragon Overlay: the viewers' colours (closed until `dragon.enabled`)
  miniGames, // démonstration C: a historical module joining the host (settings + supervision)
];
