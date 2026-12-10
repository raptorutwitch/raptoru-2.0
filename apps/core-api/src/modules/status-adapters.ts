import type { WordGameState } from '@raptoru/schemas';
import type { ModuleDefinition } from './kit.js';
import {
  wordGameChanges,
  wordGameViewerState,
} from '../word-game/viewer-state.js';

// Supervision adapters of historical modules (architecture/MIGRATIONS.md, strategy B « état seulement »): the module keeps
// its engine, its switch, its settings and its screens; the host only READS what really works, so the Control Center
// and the « Modules du socle » page tell it like every other module. Nothing here writes or executes anything.

const plural = (n: number, one: string, many: string) =>
  `${n} ${n > 1 ? many : one}`;

/** Jeu des mots (docs/WORD_GAME*.md): its durable switch (H8), the live, the next word — its service's own state. */
export function wordGameModule(service: {
  state(channelId: string): Promise<WordGameState>;
  onChange(listener: (channelId: string) => void): () => void;
}): ModuleDefinition {
  return {
    id: 'word_game',
    label: 'Jeu des mots',
    description:
      'Des mots à trouver dans le chat pendant le live : interrupteur et intervalle dans sa page.',
    category: 'jeux',
    capabilities: ['supervision'],
    // Its own switch, read directly (same default as its service: on): the extension's view reads through it.
    async enabled(ctx, q, channelId) {
      return (
        (
          await q.query<{ enabled: boolean }>(
            'select enabled from word_game_channels where channel_id = $1',
            [channelId],
          )
        )[0]?.enabled ?? true
      );
    },
    // The extension's « Jeu des mots » view (ROADMAP § 3.3 A): shuffles only, never the answer of an active word.
    viewerState: (ctx, channelId) =>
      wordGameViewerState(ctx.db, channelId, ctx.clock.now()),
    // Its realtime (docs/WORD_GAME_EXTENSION.md): a bare version by long-poll, woken by the service's committed changes.
    changes: (ctx, channelId, after, waitMs) =>
      wordGameChanges(ctx.db, channelId, after, waitMs, (l) =>
        service.onChange(l),
      ),
    async status(ctx, channelId) {
      const s = await service.state(channelId);
      return {
        intention: s.enabled ? 'on' : 'off',
        observed: s.running
          ? 'ready'
          : s.enabled && !s.live
            ? 'waiting'
            : 'unknown',
        summary: s.running
          ? 'Des mots tombent dans le chat.'
          : s.stopped
            ? 'Arrêté pour ce live.'
            : s.live
              ? 'Coupé.'
              : 'Allumé, mais rien ne tombe hors live.',
        reasons:
          s.enabled && !s.live ? ['Aucun live ouvert sur la chaîne.'] : [],
        activity: s.active.length
          ? plural(s.active.length, 'mot en jeu', 'mots en jeu')
          : null,
      };
    },
  };
}

/** Boutique Halloween (docs/HALLOWEEN*.md): its switch, and Studio's overlay engine seen within 10 s. */
export const eventShopModule: ModuleDefinition = {
  id: 'event_shop',
  label: 'Boutique d’événement',
  description:
    'Les achats de l’événement (Halloween) dans l’extension et le chat, joués par l’overlay de Studio.',
  category: 'interactions',
  capabilities: ['supervision'],
  async enabled(ctx, q, channelId) {
    return (
      (
        await q.query<{ enabled: boolean }>(
          'select enabled from event_shop_settings where channel_id = $1',
          [channelId],
        )
      )[0]?.enabled ?? false
    );
  },
  async status(ctx, channelId) {
    const now = ctx.clock.now();
    const engine = (
      await ctx.db.query<{ n: number | string }>(
        'select count(*) as n from event_shop_studios where channel_id = $1 and engine_ready and seen_at > $2',
        [channelId, new Date(now.getTime() - 10_000)],
      )
    )[0];
    const ready = Number(engine?.n ?? 0) > 0;
    return {
      intention: 'on',
      observed: ready ? 'ready' : 'waiting',
      summary: ready
        ? 'L’overlay de Studio est prêt à jouer les achats.'
        : 'Aucun overlay prêt : un achat ne serait pas joué.',
      reasons: ready
        ? []
        : [
            'Overlay de l’événement absent ou pas prêt depuis plus de 10 s (source OBS, Studio).',
          ],
    };
  },
};
