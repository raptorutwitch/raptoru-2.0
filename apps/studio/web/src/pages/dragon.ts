// Dragon Overlay — Studio's screen (docs/DRAGON_OVERLAY.md § 10). The dragon's look (two colours, line, pulse) and its
// webcam frame sit beside the preview and reach the OBS sources as you move them; below, what turns the dragon (the
// chosen Twitch alerts, chance, the test button). The OBS URLs, the placement, the assets folder and the links are in
// « Réglages ». Local only: nothing here talks to the Core, Twitch or OBS.

import {
  copy,
  errText,
  esc,
  fld,
  grp,
  ic,
  morph,
  numrow,
  page,
  panelBtn,
  poller,
  row,
  run,
  stateChip,
  sw,
  toast,
} from '../ds/ds.js';
import { getJson, postJson } from '../http.js';
import { mountSettingsPanel } from '../module-settings.js';

interface Look {
  color1: string;
  color2: string;
  line: string;
  speed: number;
  mode: 'gradient' | 'solid';
}
interface Frame {
  enabled: boolean;
  thickness: number;
  intensity: number;
  speed: number;
  color1: string;
  color2: string;
  mode: 'gradient' | 'solid';
}
interface Palette {
  color1: string;
  color2: string;
  line: string;
  mode: 'gradient' | 'solid';
  frame1: string;
  frame2: string;
  frameMode: 'gradient' | 'solid';
}
interface Preset {
  name: string;
  palette: Palette;
}
interface Place {
  x: number;
  y: number;
  scale: number;
}
interface Auto {
  events: string[];
  spontaneous: boolean;
  minS: number;
  maxS: number;
}
interface Settings {
  enabled: boolean;
  assetsDir: string | null;
  idle: string;
  animation: string;
  fps: Record<string, number>;
  links: Record<string, { entries: number[]; resume: number }>;
  look: Look;
  frame: Frame;
  place: Place;
  auto: Auto;
  presets: Preset[];
}
interface State {
  urls: { front: string; back: string; preview: string };
  settings: Settings;
  bake: {
    state: 'baking' | 'ready' | 'error';
    step?: string;
    error?: string;
    key: string | null;
    counts: {
      front: number;
      back: number;
      grid: number;
      eyes: number;
      mb: number;
    } | null;
    checks: string[];
    animations: {
      name: string;
      frames: number;
      fps: number;
      durationMs: number;
    }[];
  };
  assets: { dir: string; placeholders: boolean };
  status: {
    now: number;
    timeline: {
      name: string;
      startAt: number;
      endAt: number;
      by: string;
      entryFrame: number;
    }[];
    nextAutoAt: number | null;
  };
  webcam: { x: number; y: number; w: number; h: number };
  sources: { front: number; back: number };
  viewers: { connected: boolean; last: { by: string; at: number } | null };
}

const FAMILIES: [string, string][] = [
  ['follow', 'Follow'],
  ['subscription', 'Abonnement'],
  ['bits', 'Bits'],
  ['donation', 'Don'],
  ['raid', 'Raid'],
];
/** Sliders: section, field, label, min, max, step, unit. */
type Slider = [
  'look' | 'frame',
  string,
  string,
  number,
  number,
  number,
  string,
];
const PULSE: Slider = [
  'look',
  'speed',
  'Vitesse de pulsation',
  0,
  300,
  5,
  ' %',
];
const FRAME: Slider[] = [
  ['frame', 'thickness', 'Épaisseur', 0.5, 6, 0.1, ' px'],
  ['frame', 'intensity', 'Intensité', 0, 200, 5, ' %'],
  ['frame', 'speed', 'Vitesse du dégradé', 0, 400, 5, ' %'],
];
const REFUS: Record<string, string> = {
  disabled: 'Le dragon est désactivé.',
  unknown_animation:
    'Pas de rotation dans le dossier (fichiers « …-rotation_0000.png »).',
  invalid_assets_dir: 'Chemin complet attendu (ex. C:\\…\\Dragon Bellaphone).',
  invalid_auto: 'Délais : nombres entiers, le minimum avant le maximum.',
  invalid_place: 'Placement invalide (échelle de 10 à 400 %).',
  invalid_links: 'Raccords : des numéros de frame entiers (ex. 0, 12, 24).',
  invalid_presets:
    'Preset refusé (nom de 1 à 40 caractères, 40 presets au plus).',
};

const secs = (ms: number) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
const mins = (ms: number) =>
  ms >= 60_000
    ? `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`
    : secs(ms);
const byText = (by: string) =>
  by === 'studio'
    ? 'test Studio'
    : by === 'spontane'
      ? 'spontanée'
      : by.startsWith('twitch:')
        ? (FAMILIES.find(([k]) => `twitch:${k}` === by)?.[1] ?? by.slice(7))
        : by;
const num = (v: number, step: number) =>
  (step < 1 ? v.toFixed(1) : String(v)).replace('.', ',');

export function mountDragonPage(root: HTMLElement) {
  const p = page(root, { title: 'Dragon', mod: 'dragon', panel: true });
  p.body.innerHTML = `<div class="drg">
    <div class="drg-main">
      <div class="d-scn drg-scn" data-scn><div class="d-scn__fit" data-fit></div><span class="d-scn__tag">Aperçu · rendu exact de la source OBS</span></div>
      <div class="drg-bar" data-bar></div>
      <div class="drg-status" data-status></div>
      <section class="drg-trig" data-trig></section>
    </div>
    <div class="drg-side">
      <aside class="drg-look" data-look></aside>
      <aside class="drg-look drg-viewers">
        <div data-viewers-panel></div>
        <small class="d-muted" data-viewers-note></small>
      </aside>
    </div>
  </div>`;
  // The viewers' colours (extension): price, shared cooldown and the opening of the purchases live in the Core.
  mountSettingsPanel(
    p.body.querySelector<HTMLElement>('[data-viewers-panel]')!,
    'Couleurs par les viewers (extension)',
    ['dragon.enabled', 'dragon.prix', 'dragon.cooldown_s'],
  );
  const q = (k: string) => p.body.querySelector<HTMLElement>(`[data-${k}]`)!;
  const scn = q('scn');
  const fit = q('fit');
  new ResizeObserver(() => {
    fit.style.transform = `scale(${scn.clientWidth / 1920 || 1})`;
  }).observe(scn);

  let st: State | null = null;
  // The preview draws the dragon a third time (its own GPU memory): closed by default, never left open during a live.
  let preview = false;

  const apply = (next: State) => {
    st = next;
    render();
  };
  const refresh = async () => apply(await getJson<State>('/api/dragon/state'));
  const send = async (path: string, body: unknown) => {
    const out = await postJson<State & { state?: State }>(path, body);
    apply(out.state ?? out);
  };

  // Sliders glide on the sources while they move: one request at a time, the latest values win.
  const pending: Record<string, Record<string, unknown>> = {};
  let busy = false;
  const sendLive = async (section: string, patch: Record<string, unknown>) => {
    pending[section] = { ...pending[section], ...patch };
    if (busy) return;
    busy = true;
    while (Object.keys(pending).length) {
      const body = { ...pending };
      for (const k of Object.keys(pending)) delete pending[k];
      try {
        await send('/api/dragon/settings', body);
      } catch (e) {
        toast(errText(e, REFUS), { bad: true });
      }
    }
    busy = false;
  };

  const slider = ([sec, k, label, min, max, step, unit]: Slider, v: number) =>
    `<label class="drg-sl"><span>${label}</span><input class="d-range" type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-sl="${sec}.${k}"><b data-out="${sec}.${k}">${num(v, step)}${unit}</b></label>`;
  const color = (
    sec: string,
    k: string,
    v: string,
    label: string,
    hint: string,
  ) =>
    `<label class="drg-color"><input type="color" data-col="${sec}.${k}" value="${esc(v)}" aria-label="${esc(label)}"><span><b>${label}</b><small>${esc(hint)}</small></span></label>`;

  function render() {
    if (!st) return;
    const s = st.settings;
    const b = st.bake;
    const live = st.sources.front + st.sources.back;
    morph(
      p.state,
      !s.enabled
        ? stateChip('off', 'Désactivé')
        : b.state === 'baking'
          ? stateChip('w', 'Préparation du dragon…')
          : b.state === 'error'
            ? stateChip('r', 'Dossier illisible')
            : stateChip(
                live ? 'live' : 'w',
                live
                  ? `Sources OBS : ${st.sources.back ? 'arrière ✓' : 'arrière —'} · ${st.sources.front ? 'avant ✓' : 'avant —'}`
                  : 'Aucune source OBS connectée',
              ),
    );
    morph(
      p.actions,
      `<label class="drg-on">${sw(s.enabled, 'data-enabled', 'Dragon actif')}<span>${s.enabled ? 'Actif' : 'Désactivé'}</span></label>${panelBtn(p.panel.isOpen())}`,
    );

    if (preview && !fit.querySelector('iframe'))
      fit.innerHTML = `<iframe title="Aperçu du dragon" src="${esc(st.urls.preview)}"></iframe>`;
    else if (!preview)
      morph(
        fit,
        `<div class="drg-nopv"><button type="button" class="d-btn" data-preview>${ic('eye')}Afficher l’aperçu</button><small>Il dessine le dragon une troisième fois : ferme-le pendant le live.</small></div>`,
      );

    const ready = s.enabled && b.state === 'ready';
    morph(
      q('bar'),
      `<button type="button" class="d-btn" data-rotate ${ready ? '' : 'disabled'}>${ic('repeat')}Lancer une rotation (test)</button>
      <span class="d-sp"></span>${preview ? `<button type="button" class="d-btn ghost" data-preview>Fermer l’aperçu</button>` : ''}<button type="button" class="d-btn ghost" data-stop="finish" title="La rotation en cours se termine et rend la main à l’Idle sur son raccord ; la file est vidée.">Finir proprement</button><button type="button" class="d-btn ghost" data-stop="animations" title="Retour immédiat à l’Idle (saut visible).">${ic('pause')}Couper</button>`,
    );

    const now = st.status.now;
    const tl = st.status.timeline;
    const cur = tl.find((e) => e.startAt <= now && e.endAt > now);
    const waiting = tl.filter((e) => e !== cur);
    const parts = [
      b.state === 'baking'
        ? `Préparation du dragon : ${esc(b.step ?? '')} (une seule fois par export)`
        : b.state === 'error'
          ? `<b>Dossier illisible</b> : ${esc(b.error ?? '')}`
          : '',
      cur
        ? `Rotation en cours (${esc(byText(cur.by))}), ${secs(cur.endAt - now)} restantes`
        : b.state === 'ready'
          ? `Idle`
          : '',
      ...waiting.map(
        (e) =>
          `En attente : rotation (${esc(byText(e.by))}), raccord frame ${e.entryFrame}, départ dans ${secs(e.startAt - now)}`,
      ),
      s.auto.spontaneous && st.status.nextAutoAt
        ? `Prochaine rotation spontanée dans ${mins(st.status.nextAutoAt - now)}`
        : '',
    ].filter(Boolean);
    morph(q('status'), parts.map((x) => `<span>${x}</span>`).join(''));

    q('viewers-note').textContent = !st.viewers.connected
      ? 'Pas de Core sur ce profil : les achats des viewers n’arrivent pas ici.'
      : st.viewers.last
        ? `Dernière personnalisation : ${st.viewers.last.by || 'un viewer'}, à ${new Date(st.viewers.last.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}. Appliquée seulement quand le dragon est activé et sa source OBS connectée (sinon remboursée après 2 min).`
        : 'Une demande payée est appliquée ici en fondu de 2 s, seulement quand le dragon est activé et sa source OBS connectée (sinon remboursée après 2 min).';
    morph(
      q('look'),
      `<h3>Dragon ${sw(s.look.mode === 'gradient', 'data-mode="look"', 'Dégradé animé')}</h3>
      ${color('look', 'color1', s.look.color1, s.look.mode === 'gradient' ? 'Couleur 1' : 'Couleur', 'mélangée au blanc du dessin')}
      ${s.look.mode === 'gradient' ? color('look', 'color2', s.look.color2, 'Couleur 2', 'les vagues passent de l’une à l’autre') : ''}
      <div class="drg-line"><span>Trait et halo</span><input type="color" data-col="look.line" value="${esc(s.look.line)}" aria-label="Couleur du trait"></div>
      ${s.look.mode === 'gradient' ? slider(PULSE, s.look.speed) : ''}
      <small class="d-muted">${s.look.mode === 'gradient' ? 'Dégradé animé : les deux couleurs et leurs vagues.' : 'Couleur unie.'}</small>
      <h3 class="drg-h">Cadre webcam ${sw(s.frame.enabled, 'data-frame-on', 'Cadre webcam')}</h3>
      <div class="drg-fr${s.frame.enabled ? '' : ' is-off'}">
        <div class="drg-line"><span>Dégradé animé</span>${sw(s.frame.mode === 'gradient', 'data-mode="frame"', 'Dégradé animé du cadre')}</div>
        <div class="drg-line"><span>${s.frame.mode === 'gradient' ? 'Couleurs du cadre' : 'Couleur du cadre'}</span><input type="color" data-col="frame.color1" value="${esc(s.frame.color1)}" aria-label="Couleur 1 du cadre">${s.frame.mode === 'gradient' ? `<input type="color" data-col="frame.color2" value="${esc(s.frame.color2)}" aria-label="Couleur 2 du cadre">` : ''}</div>
        ${FRAME.filter((x) => s.frame.mode === 'gradient' || x[1] !== 'speed')
          .map((x) => slider(x, s.frame[x[1] as keyof Frame] as number))
          .join('')}
      </div>
      <small class="d-muted">Néon fin et diffus, ses propres couleurs. Désactivable sans toucher au dragon.</small>
      <h3 class="drg-h">Presets</h3>
      <div class="drg-presets">${
        s.presets.length
          ? s.presets
              .map(
                (x, i) =>
                  `<div class="drg-preset"><button type="button" class="drg-preset-go" data-preset="${i}" title="Appliquer (fondu de 2 s)"><i style="background:linear-gradient(90deg, ${esc(x.palette.color1)}, ${esc(x.palette.mode === 'solid' ? x.palette.color1 : x.palette.color2)})"></i><i style="background:linear-gradient(90deg, ${esc(x.palette.frame1)}, ${esc(x.palette.frameMode === 'solid' ? x.palette.frame1 : x.palette.frame2)})"></i><span>${esc(x.name)}</span></button><button type="button" class="d-btn ghost" data-preset-del="${i}" aria-label="Supprimer ${esc(x.name)}">${ic('x')}</button></div>`,
              )
              .join('')
          : '<small class="d-muted">Aucun preset : règle les couleurs puis enregistre-les sous un nom.</small>'
      }</div>
      <div class="drg-preset-new"><input type="text" data-preset-name maxlength="40" placeholder="Nom du preset" spellcheck="false"><button type="button" class="d-btn ghost" data-preset-save>Enregistrer</button></div>`,
    );

    morph(
      q('trig'),
      `<h3>Rotation autour de la webcam <small>sans son, puis retour à l’Idle sur son raccord</small></h3>
      <div class="drg-tcard">
        <div class="drg-trow"><span class="d-lb">Quand une alerte démarre à l’écran</span>${FAMILIES.map(([k, l]) => `<label class="drg-chk"><input type="checkbox" data-family="${k}" ${s.auto.events.includes(k) ? 'checked' : ''}>${l}</label>`).join('')}</div>
        <small class="d-muted">Les alertes de Studio (follow, abonnement, bits, don, raid) : le dragon tourne quand l’alerte s’affiche. Une rafale donne au plus une rotation de plus.</small>
      </div>
      <div class="drg-tcard${s.auto.spontaneous ? '' : ' is-off'}">
        <div class="drg-trow">${sw(s.auto.spontaneous, 'data-spont', 'Rotations spontanées')}<span>Rotation spontanée toutes les</span>${fld('data-auto="minS" min="1" max="1440" step="1"', Math.round(s.auto.minS / 60), 'min')}<span>à</span>${fld('data-auto="maxS" min="1" max="1440" step="1"', Math.round(s.auto.maxS / 60), 'min')}</div>
        <small class="d-muted">Au hasard entre les deux délais, seulement quand rien ne joue. Une alerte passe toujours avant.</small>
      </div>`,
    );

    const w = st.webcam;
    const fr = (v: number) => String(v).replace('.', ',');
    p.panel.set(
      grp(
        'Sources OBS',
        'layers',
        `<p class="d-note" data-k="obs source navigateur url">Une seule source <b>Navigateur</b>, largeur 1920, hauteur 1080, placée en 0,0 sans redimensionnement, <b>au-dessus</b> de ta webcam. Laisse décochés « Arrêter la source quand elle n’est pas visible » et « Rafraîchir le navigateur quand la scène devient active ». L’ancienne source « Dragon — arrière » ne dessine plus rien : tu peux la supprimer.</p>
        <div class="drg-url" data-k="obs url dragon source"><span>Dragon ${st!.sources.front ? '<i class="d-dot live"></i>' : '<i class="d-dot off"></i>'}</span><input readonly value="${esc(st!.urls.front)}" aria-label="URL front"><button type="button" class="d-btn ghost" data-copy="front">${ic('copy')}Copier</button></div>
        <p class="d-note">Ta webcam dans OBS (Transformer → Modifier la transformation) : position <b>${fr(w.x)}, ${fr(w.y)}</b>, taille de la boîte englobante <b>${fr(w.w)} × ${fr(w.h)}</b>.</p>`,
      ) +
        grp(
          'Placement',
          'grid',
          `<p class="d-note">Dragon, cadre et webcam bougent ensemble : place le coin haut-gauche de la webcam et son échelle (100 % = 1022 × 575).</p>
          ${numrow('Gauche', fld('data-place="x" step="1"', s.place.x, 'px'), 'placement position x')}
          ${numrow('Haut', fld('data-place="y" step="1"', s.place.y, 'px'), 'placement position y')}
          ${numrow('Échelle', fld('data-place="scale" min="10" max="400" step="1"', s.place.scale, '%'), 'placement taille echelle')}`,
        ) +
        grp(
          'Assets',
          'image',
          `${row('Dossier', `<span class="drg-dir"><input type="text" data-dir value="${esc(s.assetsDir ?? '')}" placeholder="Placeholders de Studio" spellcheck="false"><button type="button" class="d-btn ghost" data-dir-save>Utiliser</button></span>`, 'assets dossier chemin after effects')}
          <div class="drg-acts"><button type="button" class="d-btn" data-reload>${ic('repeat')}Recharger</button>${s.assetsDir ? '<button type="button" class="d-btn ghost" data-dir-clear>Revenir aux placeholders</button>' : ''}</div>
          <p class="d-note">${st.assets.placeholders ? '<b>Placeholders</b> (ton dossier n’est pas branché). ' : ''}Le dossier n’est jamais modifié ; un nouvel export est préparé une fois (≈ 20 s), puis lu depuis le cache.${b.counts ? ` ${b.counts.front} dessins avant, ${b.counts.back} arrière, ${b.counts.mb} Mo.` : ''}</p>
          ${b.animations
            .map(
              (x) =>
                numrow(
                  `${x.name === s.idle ? 'Idle' : x.name} — ${x.frames} frames, ${secs(x.durationMs)}`,
                  fld(
                    `data-fps="${esc(x.name)}" min="1" max="60" step="1"`,
                    x.fps,
                    'i/s',
                  ),
                  'animation fps cadence',
                ) +
                (x.name === s.idle
                  ? ''
                  : row(
                      `${x.name} : raccords`,
                      `<span class="drg-link">entre à la place de la frame ${fld(`data-entries="${esc(x.name)}" placeholder="0" title="Frames de l’Idle (n° de fichier) où l’animation peut démarrer : 0, 12, 24"`, (s.links[x.name]?.entries ?? [0]).join(', '), '', '', 'text')} · reprise ${fld(`data-resume="${esc(x.name)}" min="0" step="1" title="Frame de l’Idle affichée juste après la dernière frame"`, s.links[x.name]?.resume ?? 0)}</span>`,
                      'raccord entree reprise transition idle',
                    )),
            )
            .join('')}
          ${b.checks.length ? `<ul class="drg-warn">${b.checks.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}`,
        ),
    );
  }

  p.body.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset.sl) {
      const [sec, k] = el.dataset.sl.split('.') as [string, string];
      const def = [PULSE, ...FRAME].find((x) => x[0] === sec && x[1] === k)!;
      const out = p.body.querySelector(`[data-out="${el.dataset.sl}"]`);
      if (out) out.textContent = `${num(Number(el.value), def[5])}${def[6]}`;
      void sendLive(sec, { [k]: Number(el.value) });
    } else if (el.dataset.col) {
      const [sec, k] = el.dataset.col.split('.') as [string, string];
      void sendLive(sec, { [k]: el.value });
    }
  });
  root.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (!st) return;
    const settings = (body: unknown, ok = '') =>
      void run(null, () => send('/api/dragon/settings', body), ok, REFUS).then(
        (done) => {
          if (!done) void refresh();
        },
      );
    if (el.matches('[data-enabled]')) settings({ enabled: el.checked });
    else if (el.matches('[data-frame-on]'))
      settings({ frame: { enabled: el.checked } });
    else if (el.dataset.mode)
      settings({
        [el.dataset.mode]: { mode: el.checked ? 'gradient' : 'solid' },
      });
    else if (el.matches('[data-spont]'))
      settings({ auto: { spontaneous: el.checked } });
    else if (el.dataset.family) {
      const set = new Set(st.settings.auto.events);
      if (el.checked) set.add(el.dataset.family);
      else set.delete(el.dataset.family);
      settings({
        auto: { events: FAMILIES.map(([k]) => k).filter((k) => set.has(k)) },
      });
    } else if (el.dataset.auto === 'minS' || el.dataset.auto === 'maxS') {
      const v = Math.max(1, Math.round(Number(el.value))) * 60;
      const a = st.settings.auto;
      // Moving one bound past the other moves both.
      settings({
        auto:
          el.dataset.auto === 'minS'
            ? { minS: v, maxS: Math.max(a.maxS, v) }
            : { maxS: v, minS: Math.min(a.minS, v) },
      });
    } else if (el.dataset.place)
      settings({ place: { [el.dataset.place]: Number(el.value) } });
    else if (el.dataset.fps)
      settings(
        { fps: { [el.dataset.fps]: Number(el.value) } },
        'Cadence enregistrée',
      );
    else if (
      el.dataset.entries !== undefined ||
      el.dataset.resume !== undefined
    ) {
      const name = el.dataset.entries ?? el.dataset.resume!;
      const box = root.querySelector<HTMLInputElement>(
        `[data-entries="${CSS.escape(name)}"]`,
      );
      const res = root.querySelector<HTMLInputElement>(
        `[data-resume="${CSS.escape(name)}"]`,
      );
      const entries = (box?.value ?? '0')
        .split(/[\s,;]+/)
        .filter(Boolean)
        .map(Number);
      settings(
        { links: { [name]: { entries, resume: Number(res?.value ?? 0) } } },
        'Raccords enregistrés',
      );
    }
  });
  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b || !st) return;
    if (b.matches('[data-preview]')) {
      preview = !preview;
      fit.innerHTML = '';
      delete fit.dataset.sig;
      render();
    } else if (b.matches('[data-rotate]'))
      void run(
        b,
        async () => {
          const out = await postJson<{ skipped?: boolean; state: State }>(
            '/api/dragon/rotate',
            {},
          );
          apply(out.state);
          if (out.skipped)
            toast('Une rotation attend déjà : pas d’empilement.');
        },
        '',
        REFUS,
      );
    else if (b.dataset.stop)
      void run(b, () => send('/api/dragon/stop', { what: b.dataset.stop }));
    else if (b.dataset.preset) {
      const x = st.settings.presets[Number(b.dataset.preset)];
      if (x)
        void run(
          b,
          () => send('/api/dragon/palette', { palette: x.palette }),
          `« ${x.name} » appliqué`,
          REFUS,
        );
    } else if (b.dataset.presetDel) {
      const i = Number(b.dataset.presetDel);
      void run(
        b,
        () =>
          send('/api/dragon/settings', {
            presets: st!.settings.presets.filter((_, j) => j !== i),
          }),
        'Preset supprimé',
        REFUS,
      );
    } else if (b.matches('[data-preset-save]')) {
      const input = root.querySelector<HTMLInputElement>('[data-preset-name]');
      const name = input?.value.trim() ?? '';
      if (!name) return toast('Donne un nom au preset.', { bad: true });
      const { look, frame, presets } = st.settings;
      const palette: Palette = {
        color1: look.color1,
        color2: look.color2,
        line: look.line,
        mode: look.mode,
        frame1: frame.color1,
        frame2: frame.color2,
        frameMode: frame.mode,
      };
      // The same name again replaces that preset.
      const rest = presets.filter(
        (x) => x.name.toLowerCase() !== name.toLowerCase(),
      );
      void run(
        b,
        async () => {
          await send('/api/dragon/settings', {
            presets: [...rest, { name, palette }],
          });
          if (input) input.value = '';
        },
        'Preset enregistré',
        REFUS,
      );
    } else if (b.dataset.copy)
      copy(st.urls[b.dataset.copy as 'front' | 'back'], 'URL copiée');
    else if (b.matches('[data-reload]'))
      void run(b, () => send('/api/dragon/reload', {}), 'Dossier relu');
    else if (b.matches('[data-dir-save]')) {
      const v = root
        .querySelector<HTMLInputElement>('[data-dir]')
        ?.value.trim();
      void run(
        b,
        () => send('/api/dragon/settings', { assetsDir: v || null }),
        'Dossier branché',
        REFUS,
      );
    } else if (b.matches('[data-dir-clear]'))
      void run(
        b,
        () => send('/api/dragon/settings', { assetsDir: null }),
        'Placeholders',
      );
  });

  const poll = poller(refresh, 1000);
  void refresh().catch((e) => toast(errText(e), { bad: true }));
  return {
    setVisible(v: boolean) {
      if (v) poll.start();
      else poll.stop();
    },
  };
}
