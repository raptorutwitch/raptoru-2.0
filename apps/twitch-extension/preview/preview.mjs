// Opens the whole-extension preview in the default browser: the extension's REAL pages (shell v2, every module, its
// real navigation) in frames of the sizes Twitch gives it, side by side, on fictitious local data.
//   npm run ext:preview   (or double-click « Apercu extension complete.cmd »)
// A local server on 127.0.0.1:4481 serves this checkout's extension with the preview's fake EBS (fake-ebs.js, bundled
// here into preview/out/, ignored by git) and the Lab's content policy: no call to the Core, Twitch, the installed
// Studio or the published extension is possible. Nothing of the repository is written. Ctrl+C (or closing the
// window) stops it. Dragon's art (never versioned) is shown when DRAGON_PREVIEW_DIR names a built kit.
import console from 'node:console';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { startServer } from '../test/responsive/server.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BUNDLE = join(HERE, 'out', 'preview-ebs.js');

/** Bundles the fake EBS (with the Core's casino engines) for the browser. */
async function build() {
  const esbuild = createRequire(join(HERE, '../../../package.json'))('esbuild');
  await esbuild.build({
    entryPoints: [join(HERE, 'fake-ebs.js')],
    outfile: BUNDLE,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    logLevel: 'warning',
    plugins: [
      {
        // The engines' only Node import (rng.ts: node:crypto's randomInt): the demo draws with Math.random anyway.
        name: 'node-crypto-stand-in',
        setup(b) {
          b.onResolve({ filter: /^node:crypto$/ }, () => ({
            path: 'node-crypto',
            namespace: 'stand-in',
          }));
          b.onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({
            contents:
              'export const randomInt = (a, b) => a + Math.floor(Math.random() * (b - a));',
            loader: 'js',
          }));
        },
      },
    ],
  });
}

// Dragon's art: the kit built by apps/studio/server/scripts/dragon-ext-kit.ts (outside the repository), else `null`.
const dragonKit = () => {
  const dir = process.env.DRAGON_PREVIEW_DIR;
  return dir && existsSync(join(dir, 'kit.json'))
    ? join(dir, 'kit.json')
    : join(HERE, 'no-kit.json');
};

export async function startPreview(port = Number(process.env.PORT || 4481)) {
  await build();
  return startServer(port, {
    csp: true,
    pages: {
      '/': join(HERE, 'index.html'),
      '/index.js': join(HERE, 'index.js'),
      '/screens.js': join(HERE, 'screens.js'),
      '/bench/preview-ebs.js': BUNDLE,
      '/bench/preview-kit.json': dragonKit(),
    },
  });
}

if (
  process.argv[1] &&
  normalize(fileURLToPath(import.meta.url)) === normalize(process.argv[1])
) {
  const server = await startPreview().catch((e) => {
    console.error(
      `Impossible de démarrer l’aperçu (${e.code ?? e.message}). Il est peut-être déjà ouvert.`,
    );
    process.exit(1);
  });
  const url = `http://127.0.0.1:${server.address().port}/`;
  console.log(
    `Aperçu de l’extension : ${url}\nFerme cette fenêtre (ou Ctrl+C) pour l’arrêter.`,
  );
  if (!process.argv.includes('--no-open')) {
    const [cmd, args] =
      process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : process.platform === 'darwin'
          ? ['open', [url]]
          : ['xdg-open', [url]];
    spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
  }
}
