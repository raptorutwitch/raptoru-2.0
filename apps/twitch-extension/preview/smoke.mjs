// Smoke test of the whole-extension preview: every starting screen opens, at PC and mobile sizes, in the role it
// needs, with no page error, no console error and no route left unanswered by the fake EBS.
//   npm run preview:smoke -w @raptoru/twitch-extension      (headless Chromium, nothing leaves the machine)
// Exits 1 on a failure. `--shots <dir>`: a screenshot per screen and size in <dir> (outside the repository).
/* global document, window */
import console from 'node:console';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { startPreview } from './preview.mjs';
import { FRAMES, SCREENS, frameUrl } from './screens.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(join(HERE, '../../../package.json'))(
  '@playwright/test',
);
const shotsAt = process.argv.indexOf('--shots');
const shots = shotsAt > 0 ? process.argv[shotsAt + 1] : null;
if (shots) mkdirSync(shots, { recursive: true });

/**
 * Hub favourites (docs/extension/HUB_FAVORIS.md): logos only, in their own row under the dots; their editor (opened by
 * previewOpen=favoris) reorders by dragging — the first logo dropped on the third slot — without being drawn again.
 */
async function checkFavorites(page) {
  const bar = await page.evaluate(() => {
    const row = document.querySelector('.rh-rail + .rh-favs');
    return (
      row && {
        pins: row.querySelectorAll('.rh-fav[data-fav]').length,
        text: row.innerText.trim(),
      }
    );
  });
  if (!bar?.pins || bar.text)
    return 'favourites: no logo-only row under the dots';
  await page
    .waitForSelector('.rh-all.is-fv-editing .rh-fe__item', { timeout: 5000 })
    .catch(() => {});
  const cells = await page.$$eval('.rh-fe__cell', (list) =>
    list.map((c) => {
      const r = c.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    }),
  );
  if (cells.length !== 8) return 'favourites editor not open';
  const order = () =>
    page.$$eval('.rh-fe__cell .rh-fe__item', (list) =>
      list.map((p) => p.dataset.fav),
    );
  const before = await order();
  await page.evaluate(
    () => (document.querySelector('.rh-fe').dataset.smoke = 'kept'),
  );
  const [[x0, y0], , [x1, y1]] = cells;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  for (let k = 1; k <= 8; k++)
    await page.mouse.move(x0 + ((x1 - x0) * k) / 8, y0 + ((y1 - y0) * k) / 8);
  await page.mouse.up();
  await page.waitForTimeout(400);
  const after = await order();
  const want = [before[1], before[2], before[0], ...before.slice(3)];
  if (after.join() !== want.join())
    return `favourites editor: drag gave ${after.join(' ')}`;
  const kept = await page.evaluate(
    () =>
      document.querySelector('.rh-all:not([hidden]) .rh-fe')?.dataset.smoke ===
      'kept',
  );
  return kept ? 'ok' : 'favourites editor drawn again or closed by the drag';
}

const server = await startPreview(Number(process.env.PORT || 4482));
const root = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const sizes = FRAMES.filter(([id]) => ['v651', 'm390'].includes(id));
const failures = [];

// The preview page itself: its frames side by side, each one the extension reaching its Hub.
{
  const page = await browser.newPage({
    viewport: { width: 1400, height: 1000 },
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${root}/?s=hub&r=viewer&f=v651,m390`);
  const ok = await page
    .waitForFunction(
      () => {
        const frames = [...document.querySelectorAll('iframe')];
        return (
          frames.length === 2 &&
          frames.every(
            (f) =>
              f.contentDocument?.querySelector('[data-view]')?.dataset.view ===
              'home',
          )
        );
      },
      null,
      { timeout: 15_000 },
    )
    .then(() => true)
    .catch(() => false);
  const bad = [ok ? '' : 'frames not at the Hub', ...errors].filter(Boolean);
  console.log(
    `${bad.length ? '✗' : '✓'} page${bad.length ? ` — ${bad.join(' | ')}` : ''}`,
  );
  if (bad.length) failures.push('page');
  await page.close();
}

for (const frame of sizes)
  for (const [screen, role] of SCREENS.flatMap((s) =>
    // The team's screens in both team roles; the Roue du Sub also with its team part.
    (s.team
      ? ['moderator', 'broadcaster']
      : s.id === 'subwheel'
        ? ['viewer', 'moderator']
        : ['viewer']
    ).map((r) => [s, r]),
  )) {
    const ctx = await browser.newContext({
      viewport: { width: frame[3], height: frame[4] },
    });
    // First-visit tours (Bonk) would cover the module: seen already, as for a returning viewer.
    await ctx.addInitScript(() => {
      try {
        window.localStorage.setItem(
          'raptoru-live:tutorial-disabled:bonk:v1',
          '1',
        );
      } catch {
        /* */
      }
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    // Belt and braces: the Lab policy already forbids any other origin.
    await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
    await page.goto(`${root}${frameUrl(frame, screen, role)}`);
    let open;
    try {
      await page.waitForFunction(
        (want) => {
          const v = document.querySelector('[data-view]')?.dataset.view;
          if (!want) return v === 'home';
          // The moderation console draws its own screen (no module body).
          if (want === 'moderation')
            return v === 'module' && !!document.querySelector('.modv2');
          const key =
            document.querySelector('[data-scroll-key]')?.dataset.scrollKey;
          return v === 'module' && key === `module-${want}`;
        },
        screen.module ?? null,
        { timeout: 10_000 },
      );
      open = 'ok';
    } catch {
      open = `not open (${await page.evaluate(() => `${document.querySelector('[data-view]')?.dataset.view} ${document.querySelector('[data-scroll-key]')?.dataset.scrollKey ?? ''}`)})`;
    }
    await page.waitForTimeout(1500);
    if (screen.id.startsWith('profile') && !(await page.$('.mp-panel')))
      open = 'mini-profile not open';
    if (screen.id === 'profilehist' && !(await page.$('.mp-panel .mp-h')))
      open = 'mini-profile history empty';
    // The open Tombola (fixtures-shell.js): its tab hangs from the top of every screen but its own page, over the
    // interface — the screen's size is the same with and without it.
    if (open === 'ok' && screen.id !== 'raffle') {
      const tab = await page.evaluate(() => {
        const node = document.querySelector('.rl-raffle-tab');
        if (!node) return 'missing';
        // The shell and the screen it shows (Hub or module): size, place, scroll height.
        const box = () =>
          [
            document.getElementById('panel'),
            document.querySelector('.rh-hub, .jdm-module'),
          ]
            .map((e) => {
              const r = e?.getBoundingClientRect();
              return r ? `${r.x},${r.y} ${r.width}x${r.height}` : '-';
            })
            .concat(document.scrollingElement.scrollHeight)
            .join(' ');
        const withTab = box();
        // Detached (not only hidden: a :has() rule would still see it), then put back.
        const parent = node.parentNode;
        const next = node.nextSibling;
        node.remove();
        const without = box();
        parent.insertBefore(node, next);
        return withTab === without
          ? 'ok'
          : `changes the layout (${withTab} / ${without})`;
      });
      if (tab !== 'ok') open = `Tombola tab ${tab}`;
    }
    if (screen.id === 'favoris' && open === 'ok')
      open = await checkFavorites(page);
    // The console's Dragon section (a module section, docs/DRAGON_OVERLAY.md § 12.1): its fictitious history.
    if (screen.id === 'moderation' && open === 'ok') {
      await page
        .click('[data-act="go-module"][data-m="dragon"]')
        .catch(() => {});
      await page.waitForTimeout(800);
      if (!(await page.$('.drm-st')))
        open = 'Dragon moderation history missing';
    }
    // The console's Chaos section (docs/chaos/EXTENSION_INTERACTIONS.md § 9): its purchases, and a refund that goes
    // through (reason typed, the fictitious Core's answer); its own screenshot.
    if (screen.id === 'moderation' && open === 'ok') {
      // Compact console (mobile): back to its home first, where the module lines are.
      if (!(await page.$('[data-act="go-module"][data-m="chaos"]')))
        await page.click('[data-act="nav-back"]').catch(() => {});
      await page.waitForTimeout(400);
      await page
        .click('[data-act="go-module"][data-m="chaos"]')
        .catch(() => {});
      await page.waitForTimeout(1200);
      if (!(await page.$('.ix-fxmod .ixm-st')))
        open = 'Chaos moderation history missing';
      else {
        await page.click('.ix-fxmod [data-fx="ask-refund"]').catch(() => {});
        await page.fill('.ix-fxmod [data-reason]', 'aperçu').catch(() => {});
        await page.click('.ix-fxmod [data-fx="do-refund"]').catch(() => {});
        await page.waitForTimeout(600);
        if (!(await page.$('.ixm-note--ok')))
          open = 'Chaos refund not confirmed';
      }
      if (shots)
        await page.screenshot({
          path: join(shots, `${frame[0]}-moderation-chaos-${role}.png`),
        });
    }
    const misses = await page.evaluate(() => [
      ...(window.__previewMisses ?? []),
    ]);
    if (shots)
      await page.screenshot({
        path: join(shots, `${frame[0]}-${screen.id}-${role}.png`),
      });
    const bad = [
      open !== 'ok' ? open : '',
      ...errors,
      ...misses.map((m) => `unanswered ${m}`),
    ].filter(Boolean);
    console.log(
      `${bad.length ? '✗' : '✓'} ${frame[0]} ${screen.id} ${role}${bad.length ? ` — ${bad.join(' | ')}` : ''}`,
    );
    if (bad.length) failures.push(`${frame[0]} ${screen.id} ${role}`);
    await ctx.close();
  }

await browser.close();
server.close();
console.log(
  failures.length
    ? `${failures.length} échec(s) : ${failures.join(', ')}`
    : 'Aperçu : tous les écrans s’ouvrent sans erreur.',
);
process.exit(failures.length ? 1 : 0);
