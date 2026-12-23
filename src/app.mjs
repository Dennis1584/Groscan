// Groscan — API-deel
// Praat (als tussenstation) met de onofficiële Albert Heijn app-API.
// LET OP: AH heeft geen officiële publieke API. Deze endpoints zijn nagebootst van de AH-app
// en kunnen zonder waarschuwing veranderen of geblokkeerd worden. Gebruik voor eigen gebruik.

const AH = (globalThis.process && process.env.AH_BASE) || 'https://api.ah.nl';
const OFF = (globalThis.process && process.env.OFF_BASE) || 'https://world.openfoodfacts.org';
const CLIENT_ID = 'appie-ios';
const AH_HEADERS = {
  'User-Agent': 'Appie/9.28 (iPhone17,3; iPhone; CPU OS 26_1 like Mac OS X)',
  'x-client-name': 'appie-ios',
  'x-client-version': '9.28',
  'x-application': 'AHWEBSHOP',
  'Accept': 'application/json',
  'Content-Type': 'application/json',
};


let anonToken = null; // { token, exp }

export async function handleApi(request, env = {}) {
    const url = new URL(request.url);
    const p = url.pathname;
    try {
      if (p === '/api/health') return json({ ok: true });

      // Optionele toegangscode: zet in Cloudflare een variabele APP_KEY om vreemden buiten te houden.
      if (env && env.APP_KEY && request.headers.get('x-app-key') !== env.APP_KEY) {
        return json({ error: 'app_key' }, 403);
      }

      if (p === '/api/product' && request.method === 'GET') return await product(url.searchParams.get('ean'));
      if (p === '/api/search' && request.method === 'GET') return await search(url.searchParams.get('q'));
      if (p === '/api/auth/code' && request.method === 'POST') return await authCode(await request.json());
      if (p === '/api/auth/refresh' && request.method === 'POST') return await authRefresh(await request.json());
      if (p === '/api/list' && request.method === 'GET') return await getList(bearer(request));
      if (p === '/api/list/change' && request.method === 'POST') return await changeList(bearer(request), await request.json());
      if (p === '/api/receipts' && request.method === 'GET') return await receipts(bearer(request), Number(url.searchParams.get('offset')) || 0);
      if (p.startsWith('/api/receipts/') && request.method === 'GET') return await receipt(bearer(request), decodeURIComponent(p.slice(14)));
      return json({ error: 'not_found' }, 404);
    } catch (e) {
      return json({ error: 'server', message: String(e && e.message || e) }, 500);
    }
}

// ---------- helpers ----------
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}
function bearer(request) {
  const h = request.headers.get('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7) : null;
}
async function ah(path, { method = 'GET', token, body } = {}) {
  const headers = { ...AH_HEADERS };
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch(AH + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  const raw = await res.text();
  try { data = raw ? JSON.parse(raw) : null; } catch { data = { raw: raw.slice(0, 300) }; }
  return { status: res.status, ok: res.ok, data };
}
async function anon() {
  if (anonToken && anonToken.exp > Date.now() + 60_000) return anonToken.token;
  const r = await ah('/mobile-auth/v1/auth/token/anonymous', { method: 'POST', body: { clientId: CLIENT_ID } });
  if (!r.ok || !r.data || !r.data.access_token) throw new Error('AH anoniem token mislukt (' + r.status + ')');
  anonToken = { token: r.data.access_token, exp: Date.now() + (r.data.expires_in || 3600) * 1000 };
  return anonToken.token;
}
function slim(p) {
  if (!p) return null;
  const imgs = p.images || [];
  const img = (imgs.find(i => i.width >= 200 && i.width <= 400) || imgs[0] || {}).url || null;
  return {
    id: p.webshopId,
    title: p.title,
    brand: p.brand || null,
    unit: p.salesUnitSize || null,
    price: p.currentPrice ?? p.priceBeforeBonus ?? null,
    bonus: !!p.isBonus,
    image: img,
    orderable: p.orderAvailabilityStatus ? p.orderAvailabilityStatus !== 'OUT_OF_ASSORTMENT' : true,
  };
}

// ---------- product ----------
async function product(ean) {
  ean = String(ean || '').replace(/\D/g, '');
  if (ean.length < 8 || ean.length > 14) return json({ error: 'bad_ean' }, 400);
  const token = await anon();

  // 1) Directe barcode-lookup bij AH
  const tries = [ean];
  if (ean.length === 12) tries.push('0' + ean);          // UPC-A -> EAN-13
  if (ean.length === 13) tries.push('0' + ean);          // EAN-13 -> GTIN-14
  for (const g of tries) {
    const r = await ah('/mobile-services/product/search/v1/gtin/' + g, { token });
    if (r.ok && r.data) {
      const prod = r.data.webshopId ? r.data : (r.data.products && r.data.products[0]) || r.data.product;
      if (prod && prod.webshopId) return json({ source: 'ah', match: 'barcode', ean, product: slim(prod) });
    }
  }

  // 2) Niet bij AH bekend: naam opzoeken bij Open Food Facts en dan bij AH op naam zoeken
  let off = null;
  try {
    const r = await fetch(OFF + '/api/v2/product/' + ean + '.json?fields=product_name,product_name_nl,brands,quantity,image_front_small_url', {
      headers: { 'User-Agent': 'AHScanApp/1.0 (personal use)' },
    });
    if (r.ok) {
      const d = await r.json();
      if (d && d.status === 1 && d.product) {
        const pr = d.product;
        const name = pr.product_name_nl || pr.product_name || '';
        const brand = (pr.brands || '').split(',')[0].trim();
        if (name) off = { name, brand, quantity: pr.quantity || '', image: pr.image_front_small_url || null };
      }
    }
  } catch { /* Open Food Facts niet bereikbaar: negeren */ }

  if (off) {
    const q = [off.brand, off.name].filter(Boolean).join(' ');
    const s = await searchRaw(q, token);
    return json({ source: 'off', match: 'name', ean, off, suggestions: s.slice(0, 5) });
  }
  return json({ source: 'none', ean, suggestions: [] });
}

async function searchRaw(q, token) {
  if (!q) return [];
  const r = await ah('/mobile-services/product/search/v2?sortOn=RELEVANCE&size=10&query=' + encodeURIComponent(q), { token });
  if (!r.ok || !r.data) return [];
  return (r.data.products || []).map(slim).filter(Boolean);
}
async function search(q) {
  const token = await anon();
  return json({ products: await searchRaw(String(q || '').slice(0, 100), token) });
}

// ---------- login ----------
async function authCode(body) {
  // Mag de kale code zijn, de appie://-link, of de hele regel uit de Chrome-console.
  const text = String((body && body.code) || '').trim();
  const m = text.match(/[?&]code=([^&#\s'"<>]+)/);
  let code = m ? m[1] : text;
  try { code = decodeURIComponent(code); } catch { /* al leesbaar */ }
  if (!/^[\w.~+/=-]{6,2000}$/.test(code)) return json({ error: 'no_code' }, 400);
  const r = await ah('/mobile-auth/v1/auth/token', { method: 'POST', body: { clientId: CLIENT_ID, code } });
  if (r.status >= 400 && r.status < 500 && r.status !== 403 && r.status !== 429) return json({ error: 'code_expired', status: r.status }, 400);
  if (!r.ok || !r.data || !r.data.access_token) return json({ error: 'ah_unavailable', status: r.status }, 502);
  return json(tokenOut(r.data));
}
async function authRefresh(body) {
  const rt = body && body.refreshToken;
  if (!rt) return json({ error: 'no_refresh' }, 400);
  const r = await ah('/mobile-auth/v1/auth/token/refresh', { method: 'POST', body: { clientId: CLIENT_ID, refreshToken: rt } });
  if (!r.ok) return json({ error: 'refresh_failed', status: r.status }, 401);
  return json(tokenOut(r.data));
}
function tokenOut(d) {
  return { accessToken: d.access_token, refreshToken: d.refresh_token, expiresIn: d.expires_in };
}

// ---------- boodschappenlijst ----------
const LIST_PATH = '/mobile-services/shoppinglist/v2/items?orderBy=userInput&orderByParam=0';

async function readList(token) {
  let r = await ah(LIST_PATH, { token });
  if (r.status === 401) return { status: 401 };
  if (!r.ok) r = await ah('/mobile-services/shoppinglist/v2/items', { token });
  if (!r.ok) return { status: r.status, detail: r.data };
  const items = (r.data && (r.data.items || (Array.isArray(r.data) ? r.data : []))) || [];
  return {
    status: 200,
    items: items.map(i => ({
      productId: i.productDetails && i.productDetails.product ? i.productDetails.product.webshopId : (i.productId || null),
      description: i.description || (i.productDetails && i.productDetails.product && i.productDetails.product.title) || '',
      quantity: i.quantity || 0,
      done: !!(i.strikedthrough || i.strikeThrough),
    })),
  };
}

async function getList(token) {
  if (!token) return json({ error: 'not_logged_in' }, 401);
  const l = await readList(token);
  if (l.status !== 200) return json({ error: 'list_failed', status: l.status, detail: l.detail }, l.status === 401 ? 401 : 502);
  return json({ items: l.items });
}

// body: { productId?, description, delta }  (delta +1 = toevoegen, -1 = eentje eraf)
async function changeList(token, body) {
  if (!token) return json({ error: 'not_logged_in' }, 401);
  const delta = Number(body.delta || 1);
  const productId = body.productId ? Number(body.productId) : null;
  const description = String(body.description || '').slice(0, 120);
  if (!productId && !description) return json({ error: 'bad_item' }, 400);

  // Huidige hoeveelheid ophalen, want AH zet de hoeveelheid (niet optellen).
  const l = await readList(token);
  if (l.status === 401) return json({ error: 'not_logged_in' }, 401);
  let current = 0;
  if (l.status === 200) {
    const hit = l.items.find(i => productId ? i.productId === productId : (!i.productId && i.description.toLowerCase() === description.toLowerCase()));
    if (hit) current = hit.quantity;
  }
  const quantity = Math.max(0, current + delta);

  const item = productId
    ? { productId, quantity, type: 'SHOPPABLE', originCode: 'PRD', description, searchTerm: description, strikeThrough: false }
    : { description, quantity, type: 'SHOPPABLE', originCode: 'PRD', strikeThrough: false };

  let r = await ah(LIST_PATH, { method: 'PATCH', token, body: { items: [item] } });
  if (!r.ok && r.status !== 401) {
    // Oudere vorm: los item als body
    r = await ah('/mobile-services/shoppinglist/v2/items', { method: 'PATCH', token, body: item });
  }
  if (r.status === 401) return json({ error: 'not_logged_in' }, 401);
  if (!r.ok) return json({ error: 'add_failed', status: r.status, detail: r.data }, 502);
  return json({ ok: true, quantity });
}


// ---------- kassabonnen ----------
// AH heeft de bonnen naar GraphQL verhuisd; de oude REST-routes proberen we als terugval.
async function gql(token, query, variables) {
  const r = await ah('/graphql', { method: 'POST', token, body: { query, variables } });
  if (r.status === 401) return { status: 401 };
  const errors = r.data && r.data.errors;
  // AH geeft soms een deel van de gegevens samen met een foutmelding: gebruik dan wat er wel is.
  const usable = r.data && r.data.data && Object.values(r.data.data).some(v => v != null);
  if (!r.ok || !usable) return { status: r.ok ? 502 : r.status, errors: errors || r.data };
  return { status: 200, data: r.data.data };
}
const num = v => {
  if (v == null) return null;
  if (typeof v === 'object') return num(v.amount);
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

const PAGE = 50;
async function receipts(token, offset) {
  if (!token) return json({ error: 'not_logged_in' }, 401);
  const g = await gql(token,
    'query FetchPosReceipts($offset: Int!, $limit: Int!) { posReceiptsPage(pagination: {offset: $offset, limit: $limit}) { posReceipts { id dateTime totalAmount { amount } } } }',
    { offset: Math.max(0, Math.floor(offset)), limit: PAGE });
  if (g.status === 401) return json({ error: 'not_logged_in' }, 401);
  if (g.status === 200 && g.data && g.data.posReceiptsPage) {
    const list = (g.data.posReceiptsPage.posReceipts || []).map(r => ({ id: String(r.id), date: r.dateTime || null, total: num(r.totalAmount) }));
    return json({ source: 'graphql', receipts: list, hasMore: list.length === PAGE });
  }
  if (offset > 0) return json({ error: 'receipts_failed', status: g.status }, 502);
  const r = await ah('/mobile-services/v1/receipts', { token });
  if (r.status === 401) return json({ error: 'not_logged_in' }, 401);
  if (r.ok && Array.isArray(r.data)) {
    return json({ source: 'rest', receipts: r.data.map(x => ({ id: String(x.transactionId), date: x.transactionMoment || null, total: num(x.total && x.total.amount) })) });
  }
  return json({ error: 'receipts_failed', status: g.status, detail: g.errors }, 502);
}

// Regels die geen product zijn (statiegeld, tasjes, kortingen) laten we weg.
const SKIP = /^(statiegeld|emballage|bonus|korting|subtotaal|totaal|tas|draagtas|zegel|koopzegel|pinnen|betaald|airmiles|wisselgeld)\b/i;

// Een bonregel heeft een kassanummer. AH kan dat omzetten naar het product in de webshop (-1 = onbekend).
// Lukt dit niet, dan blijft gewoon de afgekorte naam van de bon staan.
async function addProducts(token, lines) {
  const ids = [...new Set(lines.map(l => Number(l.posId)).filter(n => Number.isInteger(n) && n > 0 && n < 2 ** 31))].slice(0, 150);
  if (!ids.length) return;
  try {
    const g = await gql(token, 'query Convert { ' + ids.map((n, i) => `p${i}: productConvertId(sourceId: ${n})`).join(' ') + ' }', {});
    if (g.status !== 200) return;
    const webshop = new Map();
    ids.forEach((n, i) => { const v = g.data['p' + i]; if (Number.isInteger(v) && v > 0) webshop.set(n, v); });
    const wanted = [...new Set(webshop.values())];
    if (!wanted.length) return;
    const found = new Map();
    for (let i = 0; i < wanted.length; i += 40) {
      const r = await ah('/mobile-services/product/search/v2/products?' + wanted.slice(i, i + 40).map(n => 'ids=' + n).join('&') + '&sortOn=INPUT_PRODUCT_IDS', { token });
      if (r.ok && Array.isArray(r.data)) r.data.forEach(p => { if (p && p.webshopId) found.set(p.webshopId, slim(p)); });
    }
    for (const l of lines) { const p = found.get(webshop.get(Number(l.posId))); if (p) l.product = { id: p.id, title: p.title, image: p.image, unit: p.unit }; }
  } catch { /* namen van de bon volstaan */ }
}

async function receipt(token, id) {
  if (!token) return json({ error: 'not_logged_in' }, 401);
  if (!/^[\w-]{1,80}$/.test(id)) return json({ error: 'bad_id' }, 400);
  const g = await gql(token,
    'query FetchReceipt($id: String!) { posReceiptDetails(id: $id) { id products { id quantity name price { amount } amount { amount } } discounts { name amount { amount } } payments { method amount { amount } } } }',
    { id });
  if (g.status === 401) return json({ error: 'not_logged_in' }, 401);
  let lines = null, discounts = [], total = null;
  if (g.status === 200 && g.data && g.data.posReceiptDetails) {
    lines = (g.data.posReceiptDetails.products || []).map(p => ({ posId: p.id != null ? String(p.id) : null, name: String(p.name || '').trim(), quantity: num(p.quantity) || 1, amount: num(p.amount) }));
    discounts = (g.data.posReceiptDetails.discounts || []).map(d => ({ name: String(d.name || 'Korting').trim(), amount: Math.abs(num(d.amount) || 0) })).filter(d => d.amount);
    const paid = g.data.posReceiptDetails.payments || [];
    if (paid.length) total = Math.round(paid.reduce((t, x) => t + (num(x.amount) || 0), 0) * 100) / 100;
  } else {
    const r = await ah('/mobile-services/v2/receipts/' + encodeURIComponent(id), { token });
    if (r.status === 401) return json({ error: 'not_logged_in' }, 401);
    if (r.ok && r.data && Array.isArray(r.data.receiptUiItems)) {
      lines = r.data.receiptUiItems.filter(i => i.type === 'product' && i.description).map(i => ({ posId: null, name: String(i.description).trim(), quantity: num(i.quantity) || 1, amount: num(i.amount) }));
    }
  }
  if (!lines) return json({ error: 'receipt_failed', status: g.status, detail: g.errors }, 502);
  lines = lines.filter(l => l.name && !SKIP.test(l.name) && !(l.amount != null && l.amount < 0));
  // Gewichtsartikels hebben een kommagetal als hoeveelheid: tel die als 1 stuk.
  lines.forEach(l => { if (!Number.isInteger(l.quantity) || l.quantity <= 0) l.quantity = 1; });
  await addProducts(token, lines);
  return json({ id, lines, discounts, total });
}
