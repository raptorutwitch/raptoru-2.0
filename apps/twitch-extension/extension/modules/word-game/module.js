// Jeu des mots (docs/ROADMAP.md § 3.3 A) — the ENTRY of the extension's module (shell v2): its Hub card, nothing else.
// The view (view.js, model.js) and its sheet (word-game.css) load when the module is opened (app/lazy-views.js). The
// view reads the Core's viewer state of the game (`/modules/v3/word_game/state`): the shuffles of the words to find,
// never their answer. Always offered: off live, the view says the game's own « Aucun mot en cours ! ».
import { registerSessionModule } from '../../shared/module-registry.js';

registerSessionModule({
  id: 'word_game',
  card: () => ({
    id: 'word_game',
    label: 'Jeu des mots',
    icon: '🔤',
    description: 'Les mots mélangés à trouver dans le chat',
  }),
  available: ({ state }) => Boolean(state),
  // The view starts with its own status band: no host intro above it.
  intro: false,
  lazy: {
    load: () => import('./view.js'),
    styles: ['modules/word-game/word-game.css'],
  },
  // A session refresh is absorbed (the view follows the game by itself), unless the balance changed: the host redraws
  // its header wallet then (same rule as Music Hub).
  onState: (view, next, previous) => JSON.stringify(next?.wallet ?? null) === JSON.stringify(previous?.wallet ?? null),
});
