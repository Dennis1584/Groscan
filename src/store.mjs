// Opslag van voorraad en eigen lijsten per huishouden, als JSON-bestand in DATA_DIR.
// Het huishouden wordt herkend aan een geheime code die de app zelf maakt (x-household).
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const DIR = process.env.DATA_DIR || join(process.cwd(), '.data');
const MAX = 512 * 1024;
const locks = new Map();

function fileFor(key) {
  return join(DIR, 'hh-' + createHash('sha256').update(key).digest('hex').slice(0, 32) + '.json');
}
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}
async function load(key) {
  try { return JSON.parse(await readFile(fileFor(key), 'utf8')); } catch { return { rev: 0, data: null }; }
}

export async function handleData(request) {
  const key = request.headers.get('x-household') || '';
  if (!/^[a-f0-9]{32,64}$/.test(key)) return json({ error: 'bad_household' }, 400);
  if (request.method === 'GET') return json(await load(key));
  if (request.method !== 'PUT') return json({ error: 'method' }, 405);
  const text = await request.text();
  if (text.length > MAX) return json({ error: 'too_large' }, 413);
  let body; try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  if (!body || typeof body.data !== 'object' || body.data === null) return json({ error: 'bad_body' }, 400);
  // Eén schrijver tegelijk per huishouden; wie een oude versie stuurt krijgt 409 en de nieuwste terug.
  const prev = locks.get(key) || Promise.resolve();
  let release; const mine = new Promise(r => (release = r));
  locks.set(key, prev.then(() => mine));
  await prev;
  try {
    const cur = await load(key);
    if (Number(body.rev) !== cur.rev) return json({ error: 'conflict', ...cur }, 409);
    const next = { rev: cur.rev + 1, data: body.data, savedAt: new Date().toISOString() };
    await mkdir(DIR, { recursive: true });
    const f = fileFor(key), tmp = f + '.tmp';
    await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
    await rename(tmp, f);
    return json({ rev: next.rev });
  } finally {
    release();
    if (locks.get(key) === mine) locks.delete(key);
  }
}
