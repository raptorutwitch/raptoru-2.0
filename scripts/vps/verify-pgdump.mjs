// Vérifie une archive pg_dump au format custom (-Fc) sans pg_restore ni Docker : en-tête, table des matières complète,
// lecture et décompression de CHAQUE bloc de données (gzip), lignes COPY par table. Lecture seule. Validé le 10/12/2026
// sur la copie du 07/11 (143 tables, 859 portefeuilles, 30 288 transactions, comme sa restauration d'origine).
// Usage : node scripts/vps/verify-pgdump.mjs <fichier.dmp> [table …]   → code 2 si un bloc manque ou si l'archive est tronquée.
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';

const file = process.argv[2];
const want = process.argv.slice(3);
const buf = readFileSync(file);
let p = 0;
const byte = () => buf[p++];
if (buf.subarray(0, 5).toString() !== 'PGDMP')
  throw new Error('pas une archive pg_dump custom');
p = 5;
const [vmaj, vmin, vrev] = [byte(), byte(), byte()];
const V = (a, b) => vmaj > a || (vmaj === a && vmin >= b);
const intSize = byte(),
  offSize = byte(),
  format = byte();
if (format !== 1) throw new Error(`format ${format} ≠ custom`);
const int = () => {
  const neg = byte();
  let v = 0;
  for (let i = 0; i < intSize; i++) v += buf[p++] * 2 ** (8 * i);
  return neg ? -v : v;
};
const str = () => {
  const n = int();
  if (n < 0) return null;
  const s = buf.toString('utf8', p, p + n);
  p += n;
  return s;
};
const off = () => {
  const flag = byte();
  let v = 0;
  for (let i = 0; i < offSize; i++) v += buf[p++] * 2 ** (8 * i);
  return { flag, v };
};
const algo = V(1, 15) ? byte() : int() ? 1 : 0;
const date = V(1, 4) ? Array.from({ length: 7 }, int) : null;
const db = V(1, 4) ? str() : null;
const server = V(1, 10) ? str() : null,
  dumper = V(1, 10) ? str() : null;
const n = int();
const toc = [];
for (let i = 0; i < n; i++) {
  const e = { id: int(), had: int() };
  if (V(1, 8)) {
    str();
    str();
  }
  e.tag = str();
  e.desc = str();
  if (V(1, 11)) int();
  str();
  str();
  if (V(1, 3)) str();
  if (V(1, 6)) e.ns = str();
  if (V(1, 10)) str();
  if (V(1, 14)) str();
  if (V(1, 16)) int();
  str(); // owner
  if (V(1, 9)) str(); // withOids
  if (V(1, 5)) while (str() !== null);
  e.off = off();
  toc.push(e);
}
const byId = new Map(toc.map((e) => [e.id, e]));
const rows = new Map();
let blocks = 0;
while (p < buf.length) {
  const type = byte();
  if (type === undefined) break;
  const id = int();
  const chunks = [];
  const readChunks = () => {
    for (;;) {
      const len = int();
      if (len === 0) break;
      chunks.push(buf.subarray(p, p + len));
      p += len;
    }
  };
  if (type === 1) readChunks();
  else if (type === 3) {
    for (;;) {
      const oid = int();
      if (oid === 0) break;
      readChunks();
    }
  } else throw new Error(`bloc inconnu ${type} à l'octet ${p}`);
  const raw = Buffer.concat(chunks);
  const data = algo === 1 ? inflateSync(raw) : algo === 0 ? raw : null;
  if (!data) throw new Error(`compression ${algo} non gérée`);
  const e = byId.get(id);
  if (!e) throw new Error(`bloc ${id} absent de la table des matières`);
  const lines = data
    .toString('utf8')
    .split('\n')
    .filter((l) => l && l !== '\\.').length;
  rows.set(`${e.ns}.${e.tag}`, lines);
  blocks++;
}
const expected = toc.filter((e) => e.desc === 'TABLE DATA').length;
console.log(
  JSON.stringify(
    {
      file: file.split(/[\\/]/).pop(),
      size: buf.length,
      sha256: createHash('sha256').update(buf).digest('hex'),
      archive: `${vmaj}.${vmin}.${vrev}`,
      compression: algo,
      database: db,
      server,
      dumper,
      date:
        date &&
        `${date[5] + 1900}-${String(date[4] + 1).padStart(2, '0')}-${String(date[3]).padStart(2, '0')} ${date[2]}:${String(date[1]).padStart(2, '0')}`,
      tocEntries: n,
      tables: toc.filter((e) => e.desc === 'TABLE').length,
      dataBlocksExpected: expected,
      dataBlocksRead: blocks,
      consumedAllBytes: p === buf.length,
      rows: Object.fromEntries(
        want.map((t) => [t, rows.get(`public.${t}`) ?? null]),
      ),
      totalRows: [...rows.values()].reduce((a, b) => a + b, 0),
    },
    null,
    1,
  ),
);
if (blocks !== expected || p !== buf.length) process.exit(2);
