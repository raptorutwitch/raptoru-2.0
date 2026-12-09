// Blackjack — the spectators' emotes (shared/casino/bj-watch-reactions.js, docs/CASINO.md § 18.10), in a real headless
// browser at the PC and phone sizes of the extension: a bubble never covers a protected zone of the table (cards,
// scores, bets, seats, tabs, the action bar), never more than the cap at once, a spectator's own send carries the
// table he watches, and nothing throws. Uses the bench's harness (?rx=1: the Core's `reactions` with the state).
//   node test/responsive/bj-watch-reactions.mjs [--out <folder for screenshots>]      (PORT: 4493 by default)
// Exits 1 on an overlap, a cap exceeded, a size where nothing was ever shown on a free table, or a page error.
/* global document, window -- evaluated in the page (Playwright) */
import console from 'node:console';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { startServer } from './server.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(HERE, '../../../../package.json'));
const { chromium } = require('@playwright/test');
const i = process.argv.indexOf('--out');
const OUT =
  i < 0 ? join(HERE, 'out', 'bj-watch-reactions') : process.argv[i + 1];

// [label, w, h, touch, root zoom] — the sizes of casino-matrix.mjs that matter here; the zoom of the video component
// (app/fit.js) on one PC and one phone row.
const SIZES = [
  ['pc-lecteur-normal', 563, 376, false, 1],
  ['pc-reference', 651, 434, false, 1],
  ['pc-theatre', 867, 578, false, 1],
  ['pc-plein-ecran', 1053, 702, false, 1],
  ['pc-zoom-0.8', 563, 376, false, 0.8],
  ['panel', 318, 496, false, 1],
  ['mobile-petit', 360, 780, true, 1],
  ['mobile-standard', 390, 844, true, 1],
  ['mobile-app-sous-video', 393, 484, true, 1],
  ['mobile-paysage', 844, 390, true, 1],
  ['mobile-zoom-0.85', 393, 484, true, 0.85],
];
const STATES = [
  'spectator',
  'several',
  'full',
  'myTurn',
  'split2',
  'dealerBlackjack',
];
const NAMES = [
  'Nova_',
  'K7lo',
  'un_pseudo_vraiment_long_1234',
  'Mira',
  'Zed',
  'Lou',
  'Pixel',
  'Otto',
  'Ana',
  'Rex',
  'Yuki',
  'Bo',
];
const IDS = ['r1', 'r8', 'r9', 'r2', 'r4', 'r3', 'r11', 'r12', 'r13', 'r7'];

/** In the page: every bubble against every protected zone (the module's own list + the action bar; the open picker sits above a bubble, never under). */
function audit() {
  const D = window.__bench.D;
  const felt = D.querySelector('.felt').getBoundingClientRect();
  const zones = [
    ...D.querySelectorAll(
      '.dealer .cards, .dealer > .tot, .side, .sides__t, .spot > *, .cart, .seat, .freepill, .myseat, .tabs > *, .shoe, .hist, .tip, .bar, .tot, .cards',
    ),
  ]
    .map((el) => [
      el.className?.baseVal ?? String(el.className),
      el.getBoundingClientRect(),
    ])
    .filter(([, b]) => b.width >= 1 && b.height >= 1);
  const bubbles = [...D.querySelectorAll('.wrx')].map((el) => [
    el.dataset.from,
    el.getBoundingClientRect(),
  ]);
  const hits = [];
  for (const [who, b] of bubbles) {
    if (
      b.left < felt.left - 0.5 ||
      b.top < felt.top - 0.5 ||
      b.right > felt.right + 0.5 ||
      b.bottom > felt.bottom + 0.5
    )
      hits.push(`${who} hors du tapis`);
    for (const [cls, z] of zones) {
      const w = Math.min(b.right, z.right) - Math.max(b.left, z.left);
      const h = Math.min(b.bottom, z.bottom) - Math.max(b.top, z.top);
      if (w > 0.5 && h > 0.5)
        hits.push(
          `${who} sur .${cls.split(' ').join('.')} (${Math.round(w)}×${Math.round(h)})`,
        );
    }
    for (const [other, o] of bubbles) {
      if (other === who) continue;
      if (
        Math.min(b.right, o.right) - Math.max(b.left, o.left) > 0.5 &&
        Math.min(b.bottom, o.bottom) - Math.max(b.top, o.top) > 0.5
      )
        hits.push(`${who} sur la bulle de ${other}`);
    }
  }
  return { n: bubbles.length, hits, feltW: felt.width };
}

async function main() {
  const file = (name) => join(HERE, name);
  const server = await startServer(Number(process.env.PORT || 4493), {
    pages: {
      '/demo/casino-harness.html': file('casino-harness.html'),
      '/demo/casino-harness.js': file('casino-harness.js'),
      '/demo/casino-fixtures.js': file('casino-fixtures.js'),
      '/demo/casino-fixture-client.js': file('casino-fixture-client.js'),
    },
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const bad = [];
  let shown = 0;
  const one = async ([label, w, h, touch, zoom], state) => {
    const ctx = await browser.newContext({
      viewport: { width: w, height: h },
      ...(touch ? { hasTouch: true, isMobile: true } : {}),
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(
      `${base}/demo/casino-harness.html?game=blackjack&state=${state}&rx=1`,
    );
    await page.waitForFunction(
      () => document.body.dataset.ready === '1',
      null,
      { timeout: 15000 },
    );
    if (zoom !== 1)
      await page.evaluate(
        (z) => (document.documentElement.style.zoom = String(z)),
        zoom,
      );
    await page.waitForTimeout(350);
    let max = 0;
    let seen = 0;
    const hits = new Set();
    let cap = 4;
    // Three waves of 4 spectators (12 emotes in ≈ 2 s), a player's reaction among them, measured while they live.
    for (let wave = 0; wave < 3; wave++) {
      for (let k = 0; k < 4; k++) {
        await page.evaluate((x) => window.__bench.react(x), {
          r: IDS[(wave * 4 + k) % IDS.length],
          name: NAMES[wave * 4 + k],
        });
        await page.waitForTimeout(40);
      }
      if (wave === 0)
        await page.evaluate(() => window.__bench.react({ r: 'r1', seat: 0 }));
      for (const wait of [150, 250]) {
        await page.waitForTimeout(wait);
        const a = await page.evaluate(audit);
        cap = a.feltW < 480 ? 2 : 4;
        max = Math.max(max, a.n);
        seen += a.n;
        for (const x of a.hits) hits.add(x);
      }
      if (wave === 0)
        await page.screenshot({
          path: join(OUT, `${label}-${w}x${h}-${state}.png`),
        });
    }
    // A spectator sends one himself: the picker, then the emote leaves with the table he watches.
    if (state === 'spectator') {
      await page.waitForTimeout(2900); // the bubbles above are gone: his own is never refused by the cap
      const btn = page.locator('[data-rx-open]');
      if ((await btn.count()) !== 1)
        errors.push('pas de bouton Réagir pour le spectateur');
      else {
        await btn.click();
        await page.locator('.rx-pal [data-rx]').first().click();
        await page.waitForTimeout(300);
        const sent = await page.evaluate(() =>
          window.__bench.reactions.sent.at(-1),
        );
        if (!sent?.tableId)
          errors.push(`envoi sans table : ${JSON.stringify(sent)}`);
        const a = await page.evaluate(audit);
        for (const x of a.hits) hits.add(x);
        await page.screenshot({
          path: join(OUT, `${label}-${w}x${h}-${state}-envoi.png`),
        });
      }
    } else if ((await page.locator('[data-rx-open]').count()) > 1)
      errors.push('deux boutons Réagir');
    await page.waitForTimeout(state === 'spectator' ? 2900 : 3000);
    const left = await page.evaluate(
      () => window.__bench.D.querySelectorAll('.wrx').length,
    );
    if (left) errors.push(`${left} bulle(s) jamais effacée(s)`);
    shown += seen;
    const fail = hits.size || max > cap || errors.length;
    if (fail) bad.push({ label, state, hits: [...hits], max, cap, errors });
    process.stdout.write(
      `${label} ${w}x${h} ${state}: max=${max}/${cap} vues=${seen} chevauchements=${hits.size} err=${errors.length}${fail ? `  ✗ ${[...hits, ...errors].join(' ; ')}` : ''}\n`,
    );
    await ctx.close();
  };
  // Eight screens at a time (each case waits for its bubbles to fade: ≈ 7 s).
  const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null; // ONLY='pc-reference several'
  const cases = SIZES.flatMap((size) =>
    STATES.map((state) => [size, state]),
  ).filter(([[label], state]) => !only || only.test(`${label} ${state}`));
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let c = cases.shift(); c; c = cases.shift()) await one(...c);
    }),
  );
  await browser.close();
  server.close();
  if (!shown)
    bad.push({
      label: 'toutes',
      state: '-',
      errors: ['aucune bulle affichée nulle part'],
    });
  for (const b of bad) console.error(JSON.stringify(b));
  const total = SIZES.length * STATES.length;
  console.log(
    bad.length
      ? `ÉCHEC : ${bad.length} cas`
      : `OK : ${only ? 'cas filtrés' : `${total} cas`}, captures dans ${OUT}`,
  );
  process.exit(bad.length ? 1 : 0);
}
await main();
