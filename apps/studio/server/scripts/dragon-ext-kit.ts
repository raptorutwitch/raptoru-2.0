// Dragon — the extension preview's local data (« Dragon Extension Apercu.cmd », docs/DRAGON_OVERLAY.md § 11.2): the
// preview kit built by Studio's own code (src/dragon/kit.ts) from the bake Studio already made, written as the Core
// serves it (`{ version, parts }`, parts of 40 000 base64 characters), and the palette currently on the stream.
// READ-ONLY on Studio's data folder; writes only into --out (outside the repository: the kit is the artist's art).
// Usage: tsx apps/studio/server/scripts/dragon-ext-kit.ts --data <Studio .runtime\dragon> --out <folder>
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { buildPreviewKit } from '../src/dragon/kit.ts';
import type { BakeMeta } from '../src/dragon/baked.ts';

const args = process.argv.slice(2);
const arg = (k: string) =>
  args.includes(k) ? args[args.indexOf(k) + 1] : undefined;
const data = arg('--data');
const out = arg('--out');
if (!data || !out) {
  console.error(
    'usage: dragon-ext-kit.ts --data <Studio .runtime\\dragon> --out <folder>',
  );
  process.exit(2);
}

const settings = JSON.parse(
  readFileSync(join(data, 'settings.json'), 'utf8'),
) as {
  idle?: string;
  look?: Record<string, string> & { speed?: number };
  frame?: Record<string, string> & {
    thickness?: number;
    intensity?: number;
    speed?: number;
  };
};
// The bake Studio uses: the most recent one (Studio keeps only its current bake, older ones are deleted).
const bakes = readdirSync(join(data, 'bake'))
  .map((k) => ({ k, file: join(data, 'bake', k, 'meta.json') }))
  .filter((b) => statSync(b.file, { throwIfNoEntry: false }))
  .sort((a, b) => statSync(b.file).mtimeMs - statSync(a.file).mtimeMs);
if (!bakes.length) {
  console.error(
    'Aucun précalcul du dragon : ouvre Studio › Dragon une fois pour le créer.',
  );
  process.exit(1);
}
const dir = join(data, 'bake', bakes[0]!.k);
const meta = JSON.parse(
  readFileSync(join(dir, 'meta.json'), 'utf8'),
) as BakeMeta;
// The frame and pulse of the stream, as Studio sends them (runtime.ts). ponytail: a dragon dissociated from its webcam
// (`rel`) is not carried here: the preview shows it linked; add it if the Lab must show that placement.
const style = {
  thickness: settings.frame?.thickness,
  intensity: settings.frame?.intensity,
  frameSpeed: settings.frame?.speed,
  speed: settings.look?.speed,
};
const kit = await buildPreviewKit(meta, dir, settings.idle ?? 'idle', {
  style,
});
if (!kit) {
  console.error(`Pas d’Idle « ${settings.idle} » dans le précalcul.`);
  process.exit(1);
}
const version = createHash('sha256').update(kit).digest('hex').slice(0, 16);
const b64 = kit.toString('base64');
const parts: string[] = [];
for (let i = 0; i < b64.length; i += 40_000)
  parts.push(b64.slice(i, i + 40_000));

const look = settings.look ?? {};
const frame = settings.frame ?? {};
const palette = {
  color1: look.color1,
  color2: look.color2,
  line: look.line,
  mode: look.mode,
  frame1: frame.color1 ?? look.color1,
  frame2: frame.color2 ?? look.color2,
  frameMode: frame.mode ?? look.mode,
};
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'kit.json'), JSON.stringify({ version, parts }));
writeFileSync(join(out, 'state.json'), JSON.stringify({ palette }));
console.log(
  `Kit d’aperçu ${version} : ${Math.round(kit.length / 1024)} Ko (${parts.length} morceaux) → ${out}`,
);
