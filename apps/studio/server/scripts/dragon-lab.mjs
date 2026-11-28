#!/usr/bin/env node
// Dragon Visual Lab (docs/DRAGON_OVERLAY.md § 7) — a local, temporary page to compare rendering treatments on the
// artist's real animated dragon. Reads his folder READ-ONLY (never writes there), serves each PNG by its content id,
// keeps the presets he saves in a data folder outside the repository. No Core, no Studio, no OBS, no Twitch.
//
//   node apps/studio/server/scripts/dragon-lab.mjs --src "<AE export folder>" --data "<private folder>" [--port 47830] [--open]

import { Buffer } from 'node:buffer';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { exec } from 'node:child_process';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const arg = (k, d = null) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const SRC = arg('src');
const DATA = arg('data');
const PORT = Number(arg('port', '47830'));
const LAB = join(dirname(fileURLToPath(import.meta.url)), '..', 'dragon-lab');
if (!SRC || !DATA) {
  console.error(
    'usage: dragon-lab.mjs --src <dossier des PNG> --data <dossier privé> [--port 47830] [--open]',
  );
  process.exit(2);
}

const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const files = new Map(); // id → absolute path

async function walk(dir, depth = 0) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory() && depth < 3) out.push(...(await walk(p, depth + 1)));
    else if (e.isFile() && /\.png$/i.test(e.name)) out.push(p);
  }
  return out;
}

/** Every PNG sequence of the folder, by role: lines, colour fills, After Effects composites (the reference). */
async function manifest() {
  files.clear();
  const seq = {};
  for (const p of await walk(SRC)) {
    const rel = plain(relative(SRC, p).replaceAll('\\', '/'));
    const name = rel.split('/').pop();
    const m = /^(.*?)_(\d{1,6})\.png$/.exec(name);
    if (!m) continue;
    const part = /tete/.test(rel)
      ? 'tete'
      : /queue/.test(rel)
        ? 'queue'
        : /corps/.test(rel)
          ? 'corps'
          : null;
    if (!part) continue;
    const role = rel.includes('/')
      ? 'comp'
      : name.startsWith('couleur')
        ? 'fill'
        : 'line';
    const data = await readFile(p);
    const id = createHash('sha1').update(data).digest('hex').slice(0, 16);
    files.set(id, p);
    ((seq[role] ??= {})[part] ??= []).push([Number(m[2]), id]);
  }
  for (const role of Object.values(seq))
    for (const [k, list] of Object.entries(role))
      role[k] = list.sort((a, b) => a[0] - b[0]).map(([, id]) => id);
  return { source: SRC, ...seq };
}

async function presets() {
  try {
    return JSON.parse(await readFile(join(DATA, 'presets.json'), 'utf8'));
  } catch {
    return [];
  }
}

const TYPES = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css',
};
const send = (res, status, body, type = 'application/json') => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(
    typeof body === 'string' || Buffer.isBuffer(body)
      ? body
      : JSON.stringify(body),
  );
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (
      req.headers.host !== `127.0.0.1:${PORT}` &&
      req.headers.host !== `localhost:${PORT}`
    )
      return send(res, 403, { error: 'forbidden_host' });
    const p = url.pathname;
    if (p === '/')
      return send(
        res,
        200,
        await readFile(join(LAB, 'index.html')),
        TYPES.html,
      );
    const asset = /^\/([a-z-]+)\.(js|css)$/.exec(p);
    if (asset)
      return send(
        res,
        200,
        await readFile(join(LAB, `${asset[1]}.${asset[2]}`)),
        TYPES[asset[2]],
      );
    if (p === '/api/manifest') return send(res, 200, await manifest());
    const img = /^\/api\/img\/([a-f0-9]{16})$/.exec(p);
    if (img && files.has(img[1])) {
      res.writeHead(200, {
        'content-type': 'image/png',
        'cache-control': 'private, max-age=3600',
      });
      return res.end(await readFile(files.get(img[1])));
    }
    if (p === '/api/presets' && req.method === 'GET')
      return send(res, 200, await presets());
    if (p === '/api/presets' && req.method === 'POST') {
      let raw = '';
      for await (const c of req) {
        raw += c;
        if (raw.length > 256 * 1024)
          return send(res, 413, { error: 'too_large' });
      }
      const body = JSON.parse(raw);
      const name = String(body.name ?? '')
        .trim()
        .slice(0, 80);
      if (!name) return send(res, 400, { error: 'name' });
      const list = (await presets()).filter((x) => x.name !== name);
      if (!body.delete)
        list.push({ name, savedAt: new Date().toISOString(), data: body.data });
      await mkdir(DATA, { recursive: true });
      await writeFile(
        join(DATA, 'presets.json.tmp'),
        JSON.stringify(list, null, 1),
      );
      await rename(join(DATA, 'presets.json.tmp'), join(DATA, 'presets.json'));
      return send(res, 200, list);
    }
    send(res, 404, { error: 'not_found' });
  } catch (e) {
    send(res, 500, { error: String(e.message ?? e) });
  }
});
server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}/`;
  console.log(
    `Dragon Visual Lab : ${url}\nSource (lecture seule) : ${SRC}\nPresets : ${join(DATA, 'presets.json')}`,
  );
  if (process.argv.includes('--open')) exec(`start "" "${url}"`);
});
