// « Mes actions » (shared/history-format.js) : les lignes communes à l'écran Historique et à l'onglet Historique du
// mini-profil — fusion reçus + lectures récentes sans doublon, ordre, libellés et statut inconnu.
import { describe, expect, it } from 'vitest';
import {
  historyLine,
  historyRows,
} from '../extension/shared/history-format.js';

describe('historique du viewer', () => {
  it('fusionne reçus et lectures récentes, sans doublon, du plus récent au plus ancien, limité', () => {
    const state = {
      action_receipts: [
        {
          id: 'a',
          action: 'tts',
          status: 'queued',
          created_at: '2026-12-10T10:00:00Z',
        },
        {
          id: 'b',
          action: 'bonk',
          status: 'executed',
          created_at: '2026-12-10T12:00:00Z',
        },
      ],
      recent_activity: [
        { id: 'b', action: 'bonk', created_at: '2026-12-10T12:00:00Z' },
        {
          id: 'c',
          action: 'soundboard',
          detail: 'Son 02',
          created_at: '2026-12-10T11:00:00Z',
        },
      ],
    };
    const rows = historyRows(state);
    expect(rows.map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(rows[1].status).toBe('played');
    expect(historyRows(state, 2)).toHaveLength(2);
    expect(historyRows({})).toEqual([]);
  });

  it('une ligne : résumé, coût, statut court et long, heure ; statut inconnu = vérification', () => {
    const line = historyLine(
      {
        action: 'bonk',
        detail: 'Bonk',
        quantity: 3,
        target_login: '@Viewer_C',
        status: 'executed',
        cost: 600,
        currency: 'jetons',
        created_at: '2026-12-10T12:00:00Z',
      },
      'Moi',
    );
    expect(line).toMatchObject({
      status: 'executed',
      statusShort: 'Exécutée',
      summary: 'Bonk ×3 → @Viewer_C',
      cost: '600 jetons',
      icon: '🔨',
      iso: '2026-12-10T12:00:00.000Z',
    });
    expect(line.when).toMatch(/^\d{2}:\d{2}$/);
    // Someone else's row is prefixed; a TTS never shows its text; an unknown status reads « Vérif. ».
    expect(
      historyLine(
        { action: 'tts', detail: 'secret', login: 'Autre', status: 'zzz' },
        'Moi',
      ),
    ).toMatchObject({
      summary: '@Autre · TTS',
      status: 'review',
      statusShort: 'Vérif.',
      when: '',
    });
  });
});
