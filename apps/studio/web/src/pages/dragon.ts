// Dragon Overlay — Studio's screen (docs/DRAGON_OVERLAY.md). The preview is the real OBS page (both sources around a
// stand-in webcam), the appearance sits beside it and reaches the sources as you move it; the animations and the
// prepared triggers below. The OBS URLs, the assets folder and the idle are in « Réglages ». Local only: nothing here
// talks to the Core, Twitch or OBS.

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

interface Appearance {
  color: string;
  hue: number;
  saturation: number;
  brightness: number;
  opacity: number;
  glow: number;
  glowColor: string | null;
  rainbow: boolean;
  rainbowSeconds: number;
}
type Origin = 'channel_points' | 'extension';
interface Trigger {
  id: string;
  label: string;
  kind: 'animation' | 'effect';
  animation?: string;
  effect?: {
    patch: Partial<Appearance>;
    durationS: number;
    viewerColor: boolean;
  };
  priority: number;
  cooldownS: number;
  enabled: boolean;
  origins: Origin[];
}
interface Cam {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface State {
  urls: { front: string; back: string; preview: string };
  settings: {
    enabled: boolean;
    assetsDir: string | null;
    idle: string;
    fps: Record<string, number>;
    appearance: Appearance;
    defaults: Appearance;
    transitionMs: number;
    triggers: Trigger[];
    previewCam: Cam;
    links: Record<string, { entries: number[]; resume: number }>;
  };
  assets: {
    dir: string;
    placeholders: boolean;
    scanning: boolean;
    canvas: { w: number; h: number } | null;
    warnings: string[];
    images: number;
    animations: {
      name: string;
      frames: number;
      fps: number;
      durationMs: number;
      layers: string[];
    }[];
  };
  status: {
    now: number;
    timeline: {
      name: string;
      startAt: number;
      endAt: number;
      by: string;
      entryFrame: number;
    }[];
    effects: { patch: Partial<Appearance>; endAt: number; by: string }[];
    pending: { patch: Partial<Appearance>; durationMs: number; by: string }[];
    cooldowns: Record<string, number>;
  };
  sources: { front: number; back: number };
}

const LOOK: [keyof Appearance, string, number, number, number, string][] = [
  ['hue', 'Teinte', -180, 180, 1, '°'],
  ['saturation', 'Saturation', 0, 300, 1, ' %'],
  ['brightness', 'Luminosité', 0, 200, 1, ' %'],
  ['opacity', 'Opacité', 0, 100, 1, ' %'],
  ['glow', 'Glow', 0, 100, 1, ''],
  ['rainbowSeconds', 'Vitesse arc-en-ciel', 1, 60, 1, ' s'],
];
const EFFECTS: [string, string][] = [
  ['viewer', 'Couleur choisie par le viewer'],
  ['color', 'Couleur fixe'],
  ['rainbow', 'Arc-en-ciel'],
  ['glow', 'Glow'],
  ['opacity', 'Opacité'],
];
const ORIGINS: [Origin, string][] = [
  ['channel_points', 'Points de chaîne'],
  ['extension', 'Extension'],
];
const TEST_COLORS = ['rouge', 'vert', 'bleu', 'violet', 'orange', 'rose'];
const REFUS: Record<string, string> = {
  disabled: 'Le dragon est désactivé.',
  unknown_animation: 'Animation introuvable (dossier renommé ?).',
  is_idle: 'C’est l’Idle : il joue déjà en continu.',
  queue_full: 'File pleine : attends la fin des animations en cours.',
  invalid_triggers:
    'Déclencheur refusé : vérifie le nom, les durées et le type.',
  invalid_assets_dir: 'Chemin complet attendu (ex. C:\\…\\Dragon Bellaphone).',
  invalid_preview_cam: 'Rectangle de webcam invalide.',
  invalid_color: 'Couleur non reconnue.',
};

const secs = (ms: number) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
const effectKind = (t: Trigger) => {
  const e = t.effect;
  if (!e) return 'color';
  if (e.viewerColor) return 'viewer';
  const keys = Object.keys(e.patch);
  return keys.length === 1 &&
    ['color', 'rainbow', 'glow', 'opacity'].includes(keys[0]!)
    ? keys[0]!
    : 'custom';
};
const patchText = (p: Partial<Appearance>) =>
  Object.entries(p)
    .map(([k, v]) =>
      k === 'rainbow'
        ? 'arc-en-ciel'
        : k === 'color'
          ? `couleur ${v}`
          : `${k} ${v}`,
    )
    .join(', ');
const byText = (by: string) =>
  by === 'studio' ? 'Studio' : by.replace(/^studio:/, 'test : ');

export function mountDragonPage(root: HTMLElement) {
  const p = page(root, { title: 'Dragon', mod: 'dragon', panel: true });
  p.body.innerHTML = `<div class="drg">
    <div class="drg-main">
      <div class="d-scn drg-scn" data-scn><div class="d-scn__fit" data-fit></div><span class="d-scn__tag">Aperçu · rendu exact des deux sources OBS</span></div>
      <div class="drg-bar" data-bar></div>
      <div class="drg-status" data-status></div>
      <section class="drg-trig" data-trig></section>
    </div>
    <aside class="drg-look" data-look></aside>
  </div>`;
  const q = (k: string) => p.body.querySelector<HTMLElement>(`[data-${k}]`)!;
  const scn = q('scn');
  const fit = q('fit');
  new ResizeObserver(() => {
    fit.style.transform = `scale(${scn.clientWidth / 1920 || 1})`;
  }).observe(scn);

  let st: State | null = null;
  let triggers: Trigger[] = [];

  const apply = (next: State) => {
    st = next;
    triggers = structuredClone(next.settings.triggers);
    render();
  };
  const refresh = async () => apply(await getJson<State>('/api/dragon/state'));
  const send = async (path: string, body: unknown) => {
    const out = await postJson<State & { state?: State }>(path, body);
    apply(out.state ?? out);
  };

  // The appearance glides on the sources while a slider moves: one request at a time, the latest values win.
  let look: Partial<Appearance> = {};
  let lookBusy = false;
  const sendLook = async (patch: Partial<Appearance>) => {
    Object.assign(look, patch);
    if (lookBusy) return;
    lookBusy = true;
    while (Object.keys(look).length) {
      const body = look;
      look = {};
      try {
        await send('/api/dragon/settings', { appearance: body });
      } catch (e) {
        toast(errText(e, REFUS), { bad: true });
      }
    }
    lookBusy = false;
  };
  const saveTriggers = () =>
    run(null, () => send('/api/dragon/triggers', { triggers }), '', REFUS).then(
      (ok) => {
        if (!ok) void refresh();
      },
    );

  function render() {
    if (!st) return;
    const s = st.settings;
    const a = s.appearance;
    const live = st.sources.front + st.sources.back;
    morph(
      p.state,
      !s.enabled
        ? stateChip('off', 'Désactivé')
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
    if (!fit.firstChild)
      fit.innerHTML = `<iframe title="Aperçu du dragon" src="${esc(st.urls.preview)}"></iframe>`;

    const events = st.assets.animations.filter((x) => x.name !== s.idle);
    morph(
      q('bar'),
      `${
        events.length
          ? events
              .map(
                (x) =>
                  `<button type="button" class="d-btn" data-play="${esc(x.name)}" ${s.enabled ? '' : 'disabled'}>${ic('play')}${esc(x.name)}<small>${secs(x.durationMs)}</small></button>`,
              )
              .join('')
          : `<span class="d-muted">Aucune animation ponctuelle : ajoute un dossier à côté de « ${esc(s.idle)} », puis Recharger.</span>`
      }<span class="d-sp"></span><button type="button" class="d-btn ghost" data-stop="finish" title="L’animation en cours se termine et rend la main à l’Idle sur sa frame de reprise ; la file est vidée.">Finir proprement</button><button type="button" class="d-btn ghost" data-stop="animations" title="Retour immédiat à la frame 0 de l’Idle (saut visible).">${ic('pause')}Couper</button><button type="button" class="d-btn ghost" data-stop="effects">Arrêter les effets</button>`,
    );

    const now = st.status.now;
    const tl = st.status.timeline;
    const cur = tl.find((e) => e.startAt <= now && e.endAt > now);
    const waiting = tl.filter((e) => e !== cur);
    const parts = [
      cur
        ? `En cours : <b>${esc(cur.name)}</b> (${secs(cur.endAt - now)} restantes)`
        : `Idle : <b>${esc(s.idle)}</b>`,
      ...waiting.map((e, i) =>
        i === 0 && !cur
          ? `<b>${esc(e.name)}</b> attend son raccord : frame ${e.entryFrame} de l’Idle, départ dans ${secs(e.startAt - now)}`
          : `En file : <b>${esc(e.name)}</b> (raccord frame ${e.entryFrame}, départ dans ${secs(e.startAt - now)})`,
      ),
      ...st.status.effects.map(
        (e) =>
          `Effet : ${esc(patchText(e.patch))} — ${secs(e.endAt - now)} (${esc(byText(e.by))})`,
      ),
      st.status.pending.length
        ? `Effets en attente : ${st.status.pending.map((e) => esc(patchText(e.patch))).join(', ')}`
        : '',
    ].filter(Boolean);
    morph(q('status'), parts.map((x) => `<span>${x}</span>`).join(''));

    morph(
      q('look'),
      `<h3>Apparence</h3>
      <label class="drg-color"><input type="color" data-look="color" value="${esc(a.color)}" aria-label="Couleur du dragon"><span><b>Couleur</b><small>${esc(a.color)} · blanc = couleurs du dessin</small></span></label>
      ${LOOK.map(
        ([k, label, min, max, step, unit]) =>
          `<label class="drg-sl"><span>${label}</span><input class="d-range" type="range" min="${min}" max="${max}" step="${step}" value="${a[k] as number}" data-look="${k}"><b data-out="${k}">${a[k] as number}${unit}</b></label>`,
      ).join('')}
      <div class="drg-line"><span>Couleur du glow</span>${sw(a.glowColor !== null, 'data-glow-own', 'Couleur propre du glow')}<input type="color" data-look="glowColor" value="${esc(a.glowColor ?? a.color)}" ${a.glowColor === null ? 'disabled' : ''} aria-label="Couleur du glow"></div>
      <div class="drg-line"><span>Arc-en-ciel</span>${sw(a.rainbow, 'data-rainbow', 'Arc-en-ciel')}</div>
      <label class="drg-sl"><span>Transition</span><input class="d-range" type="range" min="0" max="5000" step="100" value="${s.transitionMs}" data-transition><b data-out="transition">${s.transitionMs} ms</b></label>
      <div class="drg-acts"><button type="button" class="d-btn" data-def="restore">Rétablir le défaut</button><button type="button" class="d-btn ghost" data-def="save">Enregistrer comme défaut</button></div>`,
    );

    morph(q('trig'), triggersHtml(st));

    const cam = s.previewCam;
    p.panel.set(
      grp(
        'Sources OBS',
        'layers',
        `<p class="d-note" data-k="obs source navigateur url">Deux sources <b>Navigateur</b> en 1920 × 1080, placées en 0,0 : « Dragon — arrière » <b>sous</b> la webcam, « Dragon — avant » <b>au-dessus</b>. Idéal : une scène « Webcam Dragon » (avant, webcam, arrière) ajoutée dans tes scènes. Laisse décoché « Arrêter la source quand elle n’est pas visible ».</p>
        ${(['back', 'front'] as const)
          .map(
            (l) =>
              `<div class="drg-url" data-k="obs url ${l === 'back' ? 'arriere corps' : 'avant tete queue'}"><span>${l === 'back' ? 'Arrière (corps)' : 'Avant (tête + queue)'} ${st!.sources[l] ? '<i class="d-dot live"></i>' : '<i class="d-dot off"></i>'}</span><input readonly value="${esc(st!.urls[l])}" aria-label="URL ${l}"><button type="button" class="d-btn ghost" data-copy="${l}">${ic('copy')}Copier</button></div>`,
          )
          .join('')}`,
      ) +
        grp(
          'Assets',
          'image',
          `${row('Dossier', `<span class="drg-dir"><input type="text" data-dir value="${esc(s.assetsDir ?? '')}" placeholder="Placeholders de Studio" spellcheck="false"><button type="button" class="d-btn ghost" data-dir-save>Utiliser</button></span>`, 'assets dossier chemin')}
          <div class="drg-acts"><button type="button" class="d-btn" data-reload>${ic('repeat')}Recharger les assets</button>${s.assetsDir ? '<button type="button" class="d-btn ghost" data-dir-clear>Revenir aux placeholders</button>' : ''}</div>
          <p class="d-note">${st.assets.scanning ? 'Lecture…' : `${st.assets.placeholders ? '<b>Placeholders</b> (tes assets ne sont pas branchés). ' : ''}${st.assets.canvas ? `Canevas ${st.assets.canvas.w} × ${st.assets.canvas.h} · ` : ''}${st.assets.images} images distinctes.`}</p>
          ${st.assets.animations
            .map(
              (x) =>
                numrow(
                  `${x.name}${x.name === s.idle ? ' (Idle)' : ''} — ${x.frames > 1 ? `${x.frames} frames, ${secs(x.durationMs)}` : 'image fixe'}, ${x.layers.join(' + ')}`,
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
          ${row(
            'Idle',
            `<select data-idle aria-label="Animation Idle">${st.assets.animations
              .map(
                (x) =>
                  `<option value="${esc(x.name)}" ${x.name === s.idle ? 'selected' : ''}>${esc(x.name)}</option>`,
              )
              .join(
                '',
              )}${st.assets.animations.some((x) => x.name === s.idle) ? '' : `<option selected>${esc(s.idle)} (absent)</option>`}</select>`,
            'idle repos',
          )}
          ${st.assets.warnings.length ? `<ul class="drg-warn">${st.assets.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`,
        ) +
        grp(
          'Aperçu',
          'eye',
          `<p class="d-note">La webcam fictive de l’aperçu : mets la position et la taille de ta webcam dans OBS (Transformer).</p>
          ${(['x', 'y', 'w', 'h'] as const)
            .map((k) =>
              numrow(
                { x: 'Gauche', y: 'Haut', w: 'Largeur', h: 'Hauteur' }[k],
                fld(`data-cam="${k}" step="1"`, cam[k], 'px'),
                'webcam aperçu',
              ),
            )
            .join('')}`,
        ) +
        grp(
          'Réglages d’usine',
          'settings',
          `<div class="drg-acts" data-k="usine reinitialiser defaut"><button type="button" class="d-btn bad" data-def="factory">Revenir aux réglages d’usine</button></div>`,
        ),
    );
  }

  function triggersHtml(s: State) {
    const anims = s.assets.animations.filter((x) => x.name !== s.settings.idle);
    const cards = triggers
      .map((t, i) => {
        const kind = t.kind === 'effect' ? effectKind(t) : 'animation';
        const left = s.status.cooldowns[t.id]
          ? Math.ceil((s.status.cooldowns[t.id]! - s.status.now) / 1000)
          : 0;
        const detail =
          t.kind === 'animation'
            ? `<select data-t="${i}" data-f="animation" aria-label="Animation">${anims.map((x) => `<option ${x.name === t.animation ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}${anims.some((x) => x.name === t.animation) ? '' : `<option selected>${esc(t.animation ?? '')}</option>`}</select>`
            : `<select data-t="${i}" data-f="effect" aria-label="Effet">${EFFECTS.map(([k, l]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${l}</option>`).join('')}${kind === 'custom' ? '<option value="custom" selected>Personnalisé</option>' : ''}</select>${
                kind === 'color'
                  ? `<input type="color" data-t="${i}" data-f="color" value="${esc(t.effect?.patch.color ?? '#ffffff')}" aria-label="Couleur">`
                  : kind === 'glow' || kind === 'opacity'
                    ? fld(
                        `data-t="${i}" data-f="${kind}" min="0" max="100" step="1"`,
                        t.effect?.patch[kind] ?? 0,
                        kind === 'opacity' ? '%' : '',
                      )
                    : ''
              }${fld(`data-t="${i}" data-f="durationS" min="1" max="3600" step="1"`, t.effect?.durationS ?? 30, 's')}`;
        return `<div class="drg-tcard${t.enabled ? '' : ' is-off'}">
          <div class="drg-trow">${sw(t.enabled, `data-t="${i}" data-f="enabled"`, 'Actif')}<input class="drg-tname" data-t="${i}" data-f="label" value="${esc(t.label)}" maxlength="60" aria-label="Nom">
            <select data-t="${i}" data-f="kind" aria-label="Type"><option value="effect" ${t.kind === 'effect' ? 'selected' : ''}>Effet temporaire</option><option value="animation" ${t.kind === 'animation' ? 'selected' : ''}>Animation</option></select>${detail}</div>
          <div class="drg-trow"><span class="d-lb">Cooldown</span>${fld(`data-t="${i}" data-f="cooldownS" min="0" max="86400" step="1"`, t.cooldownS, 's')}<span class="d-lb">Priorité</span>${fld(`data-t="${i}" data-f="priority" min="0" max="10" step="1"`, t.priority, '')}
            <span class="d-lb">Sources prévues</span>${ORIGINS.map(([o, l]) => `<label class="drg-chk"><input type="checkbox" data-t="${i}" data-f="origin" value="${o}" ${t.origins.includes(o) ? 'checked' : ''}>${l}</label>`).join('')}
            <span class="d-sp"></span>${left > 0 ? `<span class="d-muted">recharge ${left} s</span>` : ''}<button type="button" class="d-btn ghost" data-test="${i}" ${s.settings.enabled ? '' : 'disabled'}>${ic('play')}Tester</button><button type="button" class="d-ib" data-del="${i}" aria-label="Supprimer">${ic('close')}</button></div>
        </div>`;
      })
      .join('');
    return `<h3>Déclencheurs <small>préparés pour les points de chaîne et l’extension — aucun n’est branché à Twitch</small></h3>
      ${cards || '<p class="d-muted">Aucun déclencheur.</p>'}
      <div class="drg-acts"><button type="button" class="d-btn ghost" data-add>${ic('plus')}Ajouter un déclencheur</button></div>`;
  }

  /** One field of a trigger card, back into the list. */
  function editTrigger(el: HTMLInputElement | HTMLSelectElement) {
    const t = triggers[Number(el.dataset.t)];
    if (!t) return;
    const f = el.dataset.f!;
    const num = Number(el.value);
    const fx = (t.effect ??= { patch: {}, durationS: 30, viewerColor: false });
    if (f === 'enabled') t.enabled = (el as HTMLInputElement).checked;
    else if (f === 'label') t.label = el.value;
    else if (f === 'cooldownS' || f === 'priority') t[f] = num;
    else if (f === 'origin') {
      const o = el.value as Origin;
      t.origins = (el as HTMLInputElement).checked
        ? [...new Set([...t.origins, o])]
        : t.origins.filter((x) => x !== o);
    } else if (f === 'kind') {
      t.kind = el.value as Trigger['kind'];
      if (t.kind === 'animation') {
        t.animation = st?.assets.animations.find(
          (x) => x.name !== st?.settings.idle,
        )?.name;
        delete t.effect;
      } else {
        delete t.animation;
        t.effect = {
          patch: { rainbow: true },
          durationS: 30,
          viewerColor: false,
        };
      }
    } else if (f === 'animation') t.animation = el.value;
    else if (f === 'effect') {
      fx.viewerColor = el.value === 'viewer';
      fx.patch =
        el.value === 'color'
          ? { color: '#ff3b3b' }
          : el.value === 'rainbow'
            ? { rainbow: true }
            : el.value === 'glow'
              ? { glow: 100 }
              : el.value === 'opacity'
                ? { opacity: 40 }
                : {};
    } else if (f === 'color') fx.patch = { color: el.value };
    else if (f === 'glow' || f === 'opacity') fx.patch = { [f]: num };
    else if (f === 'durationS') fx.durationS = num;
    void saveTriggers();
  }

  p.body.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    const k = el.dataset.look as keyof Appearance | undefined;
    if (k && el.type === 'range') {
      const out = p.body.querySelector(`[data-out="${k}"]`);
      const unit = LOOK.find(([x]) => x === k)?.[5] ?? '';
      if (out) out.textContent = `${el.value}${unit}`;
      void sendLook({ [k]: Number(el.value) });
    } else if (k && el.type === 'color') void sendLook({ [k]: el.value });
    else if (el.matches('[data-transition]')) {
      const out = p.body.querySelector('[data-out="transition"]');
      if (out) out.textContent = `${el.value} ms`;
    }
  });
  root.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.matches('[data-enabled]'))
      void run(null, () =>
        send('/api/dragon/settings', { enabled: el.checked }),
      );
    else if (el.matches('[data-glow-own]'))
      void sendLook({
        glowColor: el.checked
          ? (st?.settings.appearance.color ?? '#ffffff')
          : null,
      });
    else if (el.matches('[data-rainbow]'))
      void sendLook({ rainbow: el.checked });
    else if (el.matches('[data-transition]'))
      void run(null, () =>
        send('/api/dragon/settings', { transitionMs: Number(el.value) }),
      );
    else if (el.dataset.t !== undefined) editTrigger(el);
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
      void run(
        null,
        () =>
          send('/api/dragon/settings', {
            links: { [name]: { entries, resume: Number(res?.value ?? 0) } },
          }),
        'Raccords enregistrés',
        {
          invalid_links:
            'Raccords : des numéros de frame entiers (ex. 0, 12, 24).',
        },
      );
    } else if (el.dataset.fps)
      void run(
        null,
        () =>
          send('/api/dragon/settings', {
            fps: { [el.dataset.fps!]: Number(el.value) },
          }),
        'Cadence enregistrée',
      );
    else if (el.matches('[data-idle]'))
      void run(
        null,
        () => send('/api/dragon/settings', { idle: el.value }),
        'Idle changé',
      );
    else if (el.dataset.cam && st)
      void run(
        null,
        () =>
          send('/api/dragon/settings', {
            previewCam: {
              ...st!.settings.previewCam,
              [el.dataset.cam!]: Number(el.value),
            },
          }),
        '',
        REFUS,
      );
  });
  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b || !st) return;
    if (b.dataset.play)
      void run(
        b,
        () => send('/api/dragon/play', { animation: b.dataset.play }),
        '',
        REFUS,
      );
    else if (b.dataset.stop)
      void run(b, () => send('/api/dragon/stop', { what: b.dataset.stop }));
    else if (b.dataset.def)
      void run(
        b,
        () => send('/api/dragon/defaults', { action: b.dataset.def }),
        {
          restore: 'Apparence par défaut rétablie',
          save: 'Apparence enregistrée comme défaut',
          factory: 'Réglages d’usine rétablis',
        }[b.dataset.def],
      );
    else if (b.dataset.copy)
      copy(st.urls[b.dataset.copy as 'front' | 'back'], 'URL copiée');
    else if (b.matches('[data-reload]'))
      void run(b, () => send('/api/dragon/reload', {}), 'Assets rechargés');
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
    else if (b.dataset.test !== undefined) {
      const t = triggers[Number(b.dataset.test)];
      if (t)
        void run(
          b,
          () =>
            send('/api/dragon/trigger', {
              id: t.id,
              color:
                TEST_COLORS[Math.floor(Math.random() * TEST_COLORS.length)],
            }),
          '',
          REFUS,
        );
    } else if (b.dataset.del !== undefined) {
      triggers.splice(Number(b.dataset.del), 1);
      void saveTriggers();
    } else if (b.matches('[data-add]')) {
      let n = triggers.length + 1;
      while (triggers.some((t) => t.id === `declencheur-${n}`)) n++;
      triggers.push({
        id: `declencheur-${n}`,
        label: `Déclencheur ${n}`,
        kind: 'effect',
        effect: { patch: { rainbow: true }, durationS: 30, viewerColor: false },
        priority: 0,
        cooldownS: 60,
        enabled: false,
        origins: [],
      });
      void saveTriggers();
    }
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
