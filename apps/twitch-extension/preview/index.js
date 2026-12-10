// The preview page (served by preview.mjs): the chosen frames side by side, each one the extension's real page at its
// real size, opened on the same screen and role. Choices are kept in the address (a reload reopens the same view).
/* global document, window, URLSearchParams */
import { FRAMES, ROLES, SCREENS, frameUrl } from './screens.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);

for (const s of SCREENS) $('screen').append(new window.Option(s.label, s.id));
for (const [id, label] of ROLES) $('role').append(new window.Option(label, id));
const chosen = new Set(params.get('f')?.split(',') ?? ['v651', 'm390']);
for (const [id, label] of FRAMES) {
  const box = document.createElement('label');
  box.innerHTML = `<input type="checkbox" value="${id}"${chosen.has(id) ? ' checked' : ''}> ${label}`;
  $('frames').append(box);
}
$('screen').value = params.get('s') ?? 'hub';
$('role').value = params.get('r') ?? 'viewer';

function show() {
  const screen = SCREENS.find((s) => s.id === $('screen').value);
  // The moderation console exists only for the team: a viewer sees it as a moderator.
  if (screen.team && $('role').value === 'viewer')
    $('role').value = 'moderator';
  const role = $('role').value;
  const frames = [...$('frames').querySelectorAll('input:checked')].map((i) =>
    FRAMES.find(([id]) => id === i.value),
  );
  $('stage').replaceChildren(
    ...frames.map((frame) => {
      const fig = document.createElement('figure');
      const cap = document.createElement('figcaption');
      const url = frameUrl(frame, screen, role);
      cap.innerHTML = `<strong>${frame[1]}</strong><a target="_blank" rel="noopener">ouvrir seul ↗</a>`;
      cap.querySelector('a').href = url;
      const iframe = document.createElement('iframe');
      iframe.title = frame[1];
      iframe.width = frame[3];
      iframe.height = frame[4];
      iframe.src = url;
      fig.append(cap, iframe);
      return fig;
    }),
  );
  const next = new URLSearchParams({
    s: screen.id,
    r: role,
    f: frames.map(([id]) => id).join(','),
  });
  window.history.replaceState(null, '', `?${next}`);
}

for (const id of ['screen', 'role', 'frames'])
  $(id).addEventListener('change', show);
$('reload').addEventListener('click', show);
show();
