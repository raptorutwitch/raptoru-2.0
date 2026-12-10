// Mini-jeux › Tombola and Jeu des mots (docs/extension/HUB_FAVORIS.md § Regroupement): two tiles of the catalogue that
// open the modules' own pages (shell v2 host: `host.open`), whose way back returns to the catalogue as it was. Shown
// only while the session offers the module (`host.has`). The legacy shell gives no host: no tile, its Hub keeps their
// own cards.
import { HUB_ICON_PATHS } from './hub-carousel.js';
import { raffleIsActive } from './tombola-v1.js';

const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none">${HUB_ICON_PATHS[name]}</svg>`;

export function linkedGames({ host }) {
  if (typeof host?.open !== 'function' || typeof host?.has !== 'function') return [];
  const offered = (id) => async () => host.has(id);
  return [
    {
      id: 'raffle_join',
      label: 'Tombola',
      tagline: 'Inscris-toi au tirage et tente de remporter la cagnotte.',
      icon: svg('raffle_join'),
      cta: 'Ouvrir',
      available: offered('raffle_join'),
      go: () => host.open('raffle_join'),
      async peek() {
        const raffle = host.current?.()?.raffle;
        return raffleIsActive(raffle ?? {}) ? 'Tirage ouvert' : null;
      },
    },
    {
      id: 'word_game',
      label: 'Jeu des mots',
      tagline: 'Retrouve les mots mélangés avant le chat.',
      icon: svg('words'),
      cta: 'Ouvrir',
      available: offered('word_game'),
      go: () => host.open('word_game'),
    },
  ];
}
