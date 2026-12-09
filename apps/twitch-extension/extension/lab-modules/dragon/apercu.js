// LAB ONLY — page apercu.html : le module Dragon dans les tailles réelles de l'extension, côte à côte.
// Tailles et adresses : celles du banc Casino (test/responsive/casino-compose.mjs), dont l'adresse réelle de l'appli
// Twitch mobile (mobile.html?platform=mobile&anchor=component, correctif du 24/11).
const VIDEO = 'video_component.html?anchor=component';
const MOBILE = 'mobile.html?platform=mobile&anchor=component&mode=viewer';
const FRAMES = {
  pc: [
    ['Lecteur Twitch normal', '563 × 376 (défaut)', VIDEO, 563, 376],
    ['Composant vidéo', '651 × 434 (référence)', VIDEO, 651, 434],
    ['Panneau', '318 × 496', 'panel.html?anchor=panel', 318, 496],
    ['Plein écran', '1053 × 702', VIDEO, 1053, 702],
  ],
  mobile: [
    ['Appli Twitch Android', 'sous la vidéo, 393 × 484', MOBILE, 393, 484],
    ['Petit Android', 'sous la vidéo, 360 × 409', MOBILE, 360, 409],
    ['iPhone (simulé)', 'sous la vidéo, 390 × 460', MOBILE, 390, 460],
  ],
};
const state = { dgLive: '1', dgKit: '1' };
const base = new URL('../../', import.meta.url); // racine de l'extension servie

function draw() {
  for (const seg of document.querySelectorAll('.seg'))
    for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === state[seg.dataset.k]));
  const params = new URLSearchParams({ labModules: 'dragon', demoModule: 'dragon', ...state });
  for (const [group, frames] of Object.entries(FRAMES)) {
    const main = document.querySelector(`[data-group="${group}"]`);
    main.replaceChildren();
    for (const [title, size, page, w, h] of frames) {
      const fig = document.createElement('figure');
      const cap = document.createElement('figcaption');
      cap.innerHTML = `<b>${title}</b> · ${size}`;
      const frame = document.createElement('iframe');
      frame.width = String(w);
      frame.height = String(h);
      frame.title = title;
      frame.src = new URL(`${page}&${params}`, base).href;
      fig.append(cap, frame);
      main.append(fig);
    }
  }
}

document.addEventListener('click', (event) => {
  const b = event.target.closest('.seg button');
  const cool = event.target.closest('[data-cool]');
  if (b) state[b.closest('.seg').dataset.k] = b.dataset.v;
  else if (cool) {
    // Le faux Core lit ce même enregistrement (module.js) : le délai restant = 300 s depuis `last_at`.
    const s = JSON.parse(localStorage.getItem('lab-dragon') ?? '{}');
    const left = Number(cool.dataset.cool) * 1000;
    if (left) s.last_at = Date.now() - 300_000 + left;
    else delete s.last_at;
    localStorage.setItem('lab-dragon', JSON.stringify(s));
  } else return;
  draw();
});
draw();
