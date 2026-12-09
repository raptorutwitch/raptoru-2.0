// Shell v2 entry (loaded by app/boot.js once its first sheets are in): the single layout measurement, then the one
// viewer entry of every surface (app/main.js, which replaces overlay.js / mobile.js in this shell).
import { startLayout } from './layout.js';
import { startViewer } from './main.js';
import { RUNTIME } from '../shared/runtime-config.js';

// Lab-only modules (lab-modules/, never packaged): only where the runtime allows them (Studio Lab, responsive bench —
// no package writes `labModules`) AND the page asks for them. A failure here never stops the extension.
const labAsked = new URLSearchParams(window.location.search).get('labModules');
const labList = labAsked?.split(',') ?? []; // ?labModules=interactions,dragon : les deux maquettes ensemble
if (RUNTIME.labModules === true && labAsked === '1') {
  await import('../lab-modules/demo/module.js').catch(() => {});
}
// Maquette « Interactions » (Chaos V2, Bonk, Régie, faux Core), seule : ?labModules=interactions (docs/chaos/EXTENSION_INTERACTIONS.md).
if (RUNTIME.labModules === true && labList.includes('interactions')) {
  await import('../lab-modules/interactions/module.js').catch(() => {});
}
// Aperçu du module Dragon sur un faux Core local (lab-modules/dragon) : ?labModules=dragon.
if (RUNTIME.labModules === true && labList.includes('dragon')) {
  await import('../lab-modules/dragon/module.js').catch(() => {});
}

const layout = startLayout();
startViewer({ surface: layout.surface });
