// Read-only static server of the responsive bench (never writes a file of the repo).
//   /calib/* -> extension/ with the calibration runtime-config (local fixtures, moderator, no network)
//   /demo/*  -> extension/ with mode 'demo' (shared/demo-data.js, ?demoScenario=...)
//   /calib-v2/*, /demo-v2/* (or -legacy) -> same, with RUNTIME.shell = 'v2' (or 'legacy')
//   calib and demo allow the Lab-only modules (RUNTIME.labModules; a page adds ?labModules=1 to load them)
//   /casino/*, /casino-v2/* -> extension/ in demo mode answered by the casino demo's LOCAL Core (casino-demo/
//              local-core.js, bundled by casino-demo/build.mjs into out/casino-demo-core.js, served at
//              /bench/casino-demo-core.js): the Core's own game engines, fictitious Jetons, no network
//   /preview/*, /preview-v2/* -> extension/ in demo mode answered by the whole-extension preview's fake EBS (preview/
//              fake-ebs.js, bundled by preview/preview.mjs and handed in `pages` as /bench/preview-ebs.js): no network
//   /live/*  -> extension/ in 'test' mode (real connected client) against core.bench.invalid (never resolves):
//              no helper -> grey-screen guard (F6); requests.mjs intercepts that host with a fake Core (F2)
// The Twitch helper <script> is stripped from the HTML on the fly (no network to Twitch).
// Never use ports 4100/4110/3789 (installed Studio). Default 4471.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import process from 'node:process';
import console from 'node:console';

// BENCH_ROOT: another copy of apps/twitch-extension (e.g. a frozen V1 for reference captures).
const ROOT =
  process.env.BENCH_ROOT ||
  dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const EXT = join(ROOT, 'extension');
const CAL = join(ROOT, 'calibration');
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
};

// BENCH_DIAGNOSTICS=1: the casino demo's runtime carries the diagnostic flag of a `--diagnostic` package
// (shared/diagnostic.js: 5 taps on the title open the panel), to see a diagnostic ZIP's behaviour locally.
const DIAG = process.env.BENCH_DIAGNOSTICS === '1';
// A packaged copy (BENCH_ROOT = an extracted ZIP) names its build in the casino demo's runtime (the diagnostic's « Build »).
const PACKAGED = (() => {
  try {
    return (
      JSON.parse(
        readFileSync(join(ROOT, 'extension', 'build-manifest.json'), 'utf8'),
      ).buildId ?? null
    );
  } catch {
    return null;
  }
})();
const runtime = (variant, shell) => {
  const shellField = `${shell ? `, shell: ${JSON.stringify(shell)}` : ''}${DIAG ? ', diagnostics: true' : ''}`;
  if (variant === 'casino')
    return `import { casinoDemoCall } from '/bench/casino-demo-core.js';
export const RUNTIME = Object.freeze({ mode: 'demo', environment: 'démo locale', apiBase: '', siteUrl: '', buildId: ${JSON.stringify(PACKAGED ? `${PACKAGED} · banc local` : 'casino-demo')}${shellField}, fixtureCall: casinoDemoCall });
`;
  if (variant === 'preview')
    return `import { previewCall } from '/bench/preview-ebs.js';
export const RUNTIME = Object.freeze({ mode: 'demo', environment: 'aperçu local', apiBase: '', siteUrl: '', buildId: 'apercu'${shellField}, fixtureCall: previewCall });
`;
  if (variant === 'live')
    return `export const RUNTIME = Object.freeze({ mode: 'test', apiBase: 'https://core.bench.invalid/v1/ext', siteUrl: '', buildId: 'bench-live'${shellField} });
`;
  return variant === 'calib'
    ? `import { calibrationCall } from '../calibration/adapter.js';
export const RUNTIME = Object.freeze({ mode: 'demo', environment: 'calibration', apiBase: '', siteUrl: '', buildId: 'bench'${shellField}, labModules: true, fixtureCall: calibrationCall });\n`
    : `export const RUNTIME = Object.freeze({ mode: 'demo', apiBase: '', siteUrl: '', buildId: 'bench'${shellField}, labModules: true });\n`;
};

// The Extension Lab's policy (apps/studio/server/src/extension-lab/serve.ts): only this origin, public emote images.
// Sent by the shell comparison page (compare-shells.mjs): a page opened in Antoni's browser calls no service at all.
export const LAB_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://static-cdn.jtvnw.net https://cdn.7tv.app https://cdn.betterttv.net https://cdn.frankerfacez.com",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "frame-ancestors 'self'",
].join('; ');

/** `pages`: { '/path': file } served as is (the comparison page); `csp`: the Lab policy on every HTML page. */
export function startServer(
  port = Number(process.env.PORT || 4471),
  { pages = {}, csp = false } = {},
) {
  if ([4100, 4110, 3789].includes(port))
    throw new Error(`port ${port} is reserved for the installed Studio`);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (Object.hasOwn(pages, url.pathname)) {
        const type = TYPES[extname(pages[url.pathname]).toLowerCase()];
        res.writeHead(200, {
          'content-type': `${type}; charset=utf-8`,
          'cache-control': 'no-store',
          ...(csp ? { 'content-security-policy': LAB_CSP } : {}),
        });
        return res.end(await readFile(pages[url.pathname]));
      }
      if (url.pathname === '/bench/casino-demo-core.js') {
        res.writeHead(200, {
          'content-type': 'text/javascript; charset=utf-8',
          'cache-control': 'no-store',
        });
        return res.end(
          await readFile(
            join(
              dirname(fileURLToPath(import.meta.url)),
              'out',
              'casino-demo-core.js',
            ),
          ),
        );
      }
      // The Dragon preview's local data (kit.json, state.json), built outside the repository by
      // apps/studio/server/scripts/dragon-ext-kit.ts (the kit is the artist's art: never versioned).
      const dragon = /^\/bench\/dragon\/(kit|state)\.json$/.exec(url.pathname);
      if (dragon) {
        if (!process.env.DRAGON_PREVIEW_DIR) {
          res.writeHead(404);
          return res.end();
        }
        const json = await readFile(
          join(process.env.DRAGON_PREVIEW_DIR, `${dragon[1]}.json`),
        );
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        });
        return res.end(json);
      }
      const m =
        /^\/(calib|demo|live|casino|preview)(?:-(legacy|v2))?(\/.*)$/.exec(
          decodeURIComponent(url.pathname),
        );
      if (!m) {
        res.writeHead(404);
        return res.end();
      }
      const [, variant, shell, rel] = m;
      // The bench's fake Core (live variant) is allowed here only; the shipped list is unchanged.
      if (rel === '/shared/runtime-guard.js' && variant === 'live') {
        res.writeHead(200, {
          'content-type': 'text/javascript',
          'cache-control': 'no-store',
        });
        return res.end(`export const ALLOWED_API_BASES = Object.freeze(['https://core.bench.invalid/v1/ext']);
export const isAllowedApiBase = (b) => ALLOWED_API_BASES.includes(b);
`);
      }
      if (rel === '/shared/runtime-config.js') {
        res.writeHead(200, {
          'content-type': 'text/javascript',
          'cache-control': 'no-store',
        });
        return res.end(runtime(variant, shell || null));
      }
      const base = rel.startsWith('/calibration/') ? CAL : EXT;
      const file = normalize(join(base, rel.replace(/^\/calibration\//, '/')));
      if (!file.startsWith(normalize(base))) {
        res.writeHead(403);
        return res.end();
      }
      let body = await readFile(file);
      const type =
        TYPES[extname(file).toLowerCase()] || 'application/octet-stream';
      if (type === 'text/html')
        body = body
          .toString('utf8')
          .replace(
            /<script src="https:\/\/extension-files\.twitch\.tv[^"]*"><\/script>/,
            '',
          );
      res.writeHead(200, {
        'content-type': type,
        'cache-control': 'no-store',
        ...(csp && type === 'text/html'
          ? { 'content-security-policy': LAB_CSP }
          : {}),
      });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject); // port taken: said, never a silent hang
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

if (
  process.argv[1] &&
  normalize(fileURLToPath(import.meta.url)) === normalize(process.argv[1])
) {
  const s = await startServer();
  console.log(
    `responsive bench server on http://127.0.0.1:${s.address().port}/calib/video_component.html`,
  );
}
