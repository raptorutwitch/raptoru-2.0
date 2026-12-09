import {
  SCENE_CAPABILITIES,
  SCENE_CAPABILITY_LABELS,
  sceneAllows,
  type SceneEntry,
  type SceneUse,
  UNKNOWN_SCENE,
} from '@raptoru/schemas';
import {
  confirmBox,
  errText,
  esc,
  page,
  patch,
  poller,
  stateChip,
  sw,
  toast,
} from '../ds/ds.js';
import { getJson, postJson } from '../http.js';

// Scènes OBS (docs/OBS_SCENES.md) : ce que chaque scène offre (webcam, jeu, effets…). Les effets natifs demandent ces
// capacités au lieu de comparer des noms : renommer ou créer une scène se règle ici, sans code. La liste d'OBS est lue
// seulement (aucune scène créée ni modifiée) ; une scène déclarée mais absente d'OBS reste inactive.

interface View {
  scenes: SceneEntry[];
  saved: boolean;
  repaired: string[];
  obs: { connected: boolean; scenes?: string[]; program?: string | null };
}

const USES: [SceneUse, string][] = [
  ['creepy', 'Creepy'],
  ['brb', 'BRB'],
  ['fxCam', 'FX Cam'],
  ['colorCam', 'Couleur Cam'],
];

export function mountScenesPage(root: HTMLElement) {
  const p = page(root, { title: 'Scènes OBS', mod: 'scenes' });
  let v: View | null = null;
  let draft: SceneEntry[] | null = null;
  let error: string | null = null;
  let busy = false;

  const list = () => draft ?? v?.scenes ?? [];
  async function read() {
    try {
      v = await getJson<View>('/api/scenes');
      error = null;
    } catch (e) {
      error = errText(e);
    }
    paint();
  }
  const tick = poller(read, 5000);

  const row = (s: SceneEntry, i: number) => {
    const inObs = v?.obs.scenes?.includes(s.name);
    const live = v?.obs.program === s.name;
    const allowed = USES.filter(([u]) => sceneAllows(s, u)).map(([, l]) => l);
    return `<tr${live ? ' class="is-live"' : ''}>
      <th scope="row"><b>${esc(s.name)}</b><small>${
        live
          ? 'À l’antenne'
          : !v?.obs.connected
            ? ''
            : inObs
              ? 'Dans OBS'
              : 'Absente d’OBS : inactive'
      }</small></th>
      ${SCENE_CAPABILITIES.map(
        (k) =>
          `<td>${sw(s[k], `data-cap="${k}" data-i="${i}"`, `${SCENE_CAPABILITY_LABELS[k].label} — ${s.name}`)}</td>`,
      ).join('')}
      <td class="scn-ok">${allowed.length ? esc(allowed.join(', ')) : '<span>aucun effet</span>'}</td>
      <td><button type="button" class="d-btn sm ghost" data-del="${i}" aria-label="Retirer ${esc(s.name)}">Retirer</button></td>
    </tr>`;
  };

  function paint() {
    const dirty = draft !== null;
    patch(
      p.state,
      error
        ? stateChip('r', error)
        : !v
          ? stateChip('w', 'Lecture…')
          : !v.obs.connected
            ? stateChip(
                'off',
                'OBS non connecté : liste des scènes indisponible',
              )
            : stateChip(
                'live',
                v.obs.program
                  ? `À l’antenne : ${v.obs.program}`
                  : 'OBS connecté',
              ),
    );
    patch(
      p.actions,
      `<button type="button" class="d-btn ghost" data-reset ${busy ? 'disabled' : ''}>Valeurs d’origine</button>${
        dirty
          ? `<button type="button" class="d-btn ghost" data-cancel>Annuler</button><button type="button" class="d-btn pri" data-save ${busy ? 'disabled' : ''}>Enregistrer</button>`
          : ''
      }`,
    );
    const names = new Set(list().map((s) => s.name));
    const undeclared = (v?.obs.scenes ?? []).filter((n) => !names.has(n));
    patch(
      p.body,
      `<div class="scn">
      <p class="d-note">Chaque effet natif vérifie la scène à l’antenne : Creepy demande « Effets écran », BRB « Effets écran » et « Jeu / écran », FX Cam et Couleur Cam « Webcam » et « Effets webcam ». « Hors gameplay » coupe tout. Une scène non déclarée n’autorise aucun effet.</p>
      ${v?.repaired.length ? `<p class="d-note bad">Fichier réparé : ${esc(v.repaired.join(' · '))}. Enregistre pour le corriger.</p>` : ''}
      <div class="scn-wrap"><table class="scn-t">
        <thead><tr><th scope="col">Scène</th>${SCENE_CAPABILITIES.map(
          (k) =>
            `<th scope="col" title="${esc(SCENE_CAPABILITY_LABELS[k].hint)}">${esc(SCENE_CAPABILITY_LABELS[k].label)}</th>`,
        ).join('')}<th scope="col">Effets permis</th><th></th></tr></thead>
        <tbody>${list().map(row).join('') || `<tr><td colspan="9" class="d-empty">Aucune scène déclarée : aucun effet natif ne se lance.</td></tr>`}</tbody>
      </table></div>
      ${
        undeclared.length
          ? `<h3>Scènes d’OBS non déclarées</h3><p class="d-note">Aucun effet n’y est permis (scènes utilitaires comprises : c’est voulu).</p><div class="scn-add">${undeclared
              .map(
                (n) =>
                  `<button type="button" class="d-btn sm ghost" data-add="${esc(n)}">+ ${esc(n)}</button>`,
              )
              .join('')}</div>`
          : ''
      }
      <h3>Ajouter une scène</h3>
      <form class="scn-add" data-form><label class="d-fld"><input type="text" name="scene" maxlength="120" placeholder="Nom exact dans OBS" aria-label="Nom de la scène"></label><button type="submit" class="d-btn sm">Ajouter</button></form>
      <p class="d-note">Le nom doit être exactement celui d’OBS (majuscules, accents, espaces). Une scène ajoutée avant d’exister dans OBS reste inactive jusqu’à sa création.</p>
    </div>`,
    );
  }

  const edit = (fn: (l: SceneEntry[]) => SceneEntry[]) => {
    draft = fn(structuredClone(list()));
    paint();
  };
  const add = (name: string) => {
    const n = name.trim();
    if (!n) return;
    if (list().some((s) => s.name === n))
      return toast(`« ${n} » est déjà déclarée`, { bad: true });
    edit((l) => [...l, { name: n, ...UNKNOWN_SCENE }]);
  };
  async function send(path: string, body: unknown, done: string) {
    busy = true;
    paint();
    try {
      v = await postJson<View>(path, body);
      draft = null;
      toast(done);
    } catch (e) {
      toast(
        errText(e, {
          duplicate_scene: 'Deux scènes portent le même nom.',
          invalid_scenes: 'Liste refusée (nom vide ou trop long ?).',
        }),
        { bad: true },
      );
    } finally {
      busy = false;
      paint();
    }
  }

  root.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    const k = t.dataset.cap as (typeof SCENE_CAPABILITIES)[number] | undefined;
    if (!k) return;
    const i = Number(t.dataset.i);
    edit((l) => (l[i] ? ((l[i] = { ...l[i], [k]: t.checked }), l) : l));
  });
  root.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    add((f.elements.namedItem('scene') as HTMLInputElement).value);
  });
  root.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!t) return;
    if (t.dataset.add) return add(t.dataset.add);
    if (t.dataset.del)
      return edit((l) => l.filter((_, i) => i !== Number(t.dataset.del)));
    if (t.hasAttribute('data-cancel')) {
      draft = null;
      return paint();
    }
    if (t.hasAttribute('data-save'))
      return void send(
        '/api/scenes',
        { scenes: list() },
        'Scènes enregistrées',
      );
    if (t.hasAttribute('data-reset'))
      void confirmBox({
        title: 'Revenir aux valeurs d’origine ?',
        body: 'Les scènes d’origine (Fullscreen, Dessin, PS5, Just Chatting, Waiting screen, Dofus) remplacent la liste actuelle.',
        yes: 'Rétablir',
        danger: false,
      }).then((ok) => {
        if (ok)
          void send('/api/scenes/reset', {}, 'Valeurs d’origine rétablies');
      });
  });

  paint();
  return {
    setVisible(on: boolean) {
      if (on) tick.start();
      else tick.stop();
    },
  };
}
