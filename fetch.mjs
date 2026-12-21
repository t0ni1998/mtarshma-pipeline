// mtarshma deals pipeline - GitHub Actions side.
// Only the two jobs Cloudflare cannot do: the four Shopify stores that answer
// its IPs with 429, and short-link resolution (3rrood and friends) that answers
// its IPs with 403.
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';

const STORES = [
  { key: 'dream2000',    name: 'دريم 2000',  url: 'https://dream2000.com/products.json?limit=250' },
  { key: 'moreshopping', name: 'مور شوبنج',  url: 'https://moreshopping.com/products.json?limit=250' },
  { key: 'tawheed',      name: 'التوحيد',    url: 'https://tawheedwnour.com/products.json?limit=250' },
  { key: 'tradeline',    name: 'تريدلاين',   url: 'https://tradelinestores.com/products.json?limit=250' },
];

async function get(url, { redirect = 'follow', timeout = 20000 } = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      redirect,
      headers: { 'user-agent': UA, 'accept': 'application/json,text/html;q=0.9,*/*;q=0.8', 'accept-language': 'ar-EG,ar;q=0.9,en;q=0.8' },
      signal: AbortSignal.timeout(timeout),
    });
    const body = await r.text();
    return { ok: r.ok, status: r.status, location: r.headers.get('location'), body, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, status: 0, error: String(e && e.message || e), ms: Date.now() - t0 };
  }
}

async function fetchStore(s) {
  let r = await get(s.url);
  if (r.status === 429) { await new Promise(res => setTimeout(res, 4000)); r = await get(s.url); }
  const out = { key: s.key, name: s.name, status: r.status, ok: false, count: 0, ms: r.ms, items: [] };
  if (r.error) out.error = r.error;
  if (r.status !== 200) return out;
  try {
    const j = JSON.parse(r.body);
    const products = Array.isArray(j.products) ? j.products : [];
    out.count = products.length;
    out.items = products.map(p => {
      const v = (p.variants && p.variants[0]) || {};
      return {
        id: `${s.key}:${p.id}`,
        store: s.name,
        title: p.title,
        url: `https://${new URL(s.url).hostname}/products/${p.handle}`,
        image: (p.images && p.images[0] && p.images[0].src) || null,
        price: v.price != null ? Number(v.price) : null,
        old_price: v.compare_at_price != null ? Number(v.compare_at_price) : null,
        updated_at: p.updated_at || null,
      };
    });
    out.ok = true;
  } catch (e) {
    out.error = 'parse: ' + (e.message || e);
  }
  return out;
}

async function resolveShort(input) {
  const chain = [];
  let url = input;
  for (let hop = 0; hop < 6; hop++) {
    const r = await get(url, { redirect: 'manual', timeout: 15000 });
    chain.push({ url, status: r.status, location: r.location || null });
    if (r.status >= 300 && r.status < 400 && r.location) {
      url = new URL(r.location, url).toString();
      continue;
    }
    let title = null;
    const m = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(r.body || '');
    if (m) title = m[1].trim();
    return { input, status: r.status, final: url, hops: chain.length, chain, title, error: r.error || null };
  }
  return { input, status: chain[chain.length - 1].status, final: url, hops: chain.length, chain, title: null, error: 'too many hops' };
}

const stores = [];
for (const s of STORES) stores.push(await fetchStore(s));

let shortlinks = [];
try {
  const raw = await readFile(new URL('./shortlinks.txt', import.meta.url), 'utf8');
  const links = raw.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  for (const l of links.slice(0, 20)) shortlinks.push(await resolveShort(l));
} catch { /* no shortlinks.txt - fine */ }

const result = {
  generated_at: new Date().toISOString(),
  run: { repo: process.env.GITHUB_REPOSITORY || null, sha: process.env.GITHUB_SHA || null, run_id: process.env.GITHUB_RUN_ID || null },
  stores: stores.map(({ items, ...rest }) => rest),
  items: stores.flatMap(s => s.items),
  shortlinks,
};

await mkdir(new URL('./out/', import.meta.url), { recursive: true });
await writeFile(new URL('./out/result.json', import.meta.url), JSON.stringify(result));

// Sink: the preview Worker's ingest endpoint, from Actions secrets only.
// No keys or data are ever written into this repository.
const ingestUrl = process.env.INGEST_URL;
const ingestToken = process.env.INGEST_TOKEN;
if (ingestUrl && ingestToken) {
  try {
    const r = await fetch(ingestUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ingestToken}` },
      body: JSON.stringify(result),
      signal: AbortSignal.timeout(20000),
    });
    console.log(`ingest: ${r.status}`);
  } catch (e) {
    console.log('ingest failed: ' + (e.message || e));
  }
} else {
  console.log('ingest: skipped (no INGEST_URL / INGEST_TOKEN secrets set)');
}

console.log('store              status  ok   items  ms');
for (const s of stores) console.log(`${s.key.padEnd(18)} ${String(s.status).padEnd(7)} ${String(s.ok).padEnd(5)} ${String(s.count).padEnd(6)} ${s.ms}`);
if (shortlinks.length) {
  console.log('\nshort link                                    status  final');
  for (const l of shortlinks) console.log(`${l.input.slice(0, 44).padEnd(46)} ${String(l.status).padEnd(7)} ${l.final}`);
}
console.log(`\ntotal items: ${result.items.length}`);
