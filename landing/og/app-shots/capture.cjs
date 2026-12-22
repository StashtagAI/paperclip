// Captures the landing page's app screenshots (HAN-196) from the app's real web build, with every Supabase call
// answered from invented sample data (fixtures.cjs), so no real database or account is involved. See ../../README.md.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright node capture.cjs <web-export-dir> <out-dir> [name ...]
//
// The export must be built with EXPO_PUBLIC_SUPABASE_URL=https://mock.supabase.co. Only OpenStreetMap tiles are fetched.
const path = require('path');
const fs = require('fs');
const http = require('http');

const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');

const F = require('./fixtures.cjs');
const [webArg, outArg, ...only] = process.argv.slice(2);
if (!webArg || !outArg) throw new Error('usage: node capture.cjs <web-export-dir> <out-dir> [name ...]');
const WEB = path.resolve(webArg);
const OUT = path.resolve(outArg);
fs.mkdirSync(OUT, { recursive: true });
const SUPA = 'https://mock.supabase.co';

// ---------- static server with dynamic-route fallback ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};
function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]).replace(/\/+$/, '') || '/index';
  const direct = path.join(WEB, clean);
  for (const p of [direct, `${direct}.html`, path.join(direct, 'index.html')]) {
    if (p.startsWith(WEB) && fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  // Dynamic segments: web/list/[listId].html
  const segs = clean.split('/').filter(Boolean);
  let dir = WEB;
  for (let i = 0; i < segs.length; i++) {
    const last = i === segs.length - 1;
    const entries = fs.readdirSync(dir);
    if (last) {
      if (entries.includes(`${segs[i]}.html`)) return path.join(dir, `${segs[i]}.html`);
      const dyn = entries.find((e) => /^\[.+\]\.html$/.test(e));
      if (dyn) return path.join(dir, dyn);
    } else {
      if (entries.includes(segs[i]) && fs.statSync(path.join(dir, segs[i])).isDirectory()) dir = path.join(dir, segs[i]);
      else {
        const dyn = entries.find((e) => /^\[.+\]$/.test(e) && fs.statSync(path.join(dir, e)).isDirectory());
        if (!dyn) break;
        dir = path.join(dir, dyn);
      }
    }
  }
  return path.join(WEB, 'index.html');
}
function startServer() {
  const server = http.createServer((req, res) => {
    const file = resolveFile(req.url);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

// ---------- fixture database (superset rows: every embed any select might ask for) ----------
const catById = new Map(F.categories.map((c) => [c.id, c]));
const listById = new Map(F.lists.map((l) => [l.id, l]));
const linkById = new Map(F.links.map((l) => [l.id, l]));

function linkRow(l) {
  return {
    ...l,
    status: 'done',
    error: null,
    dismissed_at: null,
    fetch_reason: null,
    not_sorted: false,
    item_sources: l.raw_content?.item_sources ?? null,
    recipe_details: l.raw_content?.recipe_details ?? null,
  };
}
function listShallow(l) {
  const category = catById.get(l.category_id);
  return { ...l, category: { ...category } };
}
function itemRow(i) {
  const link = i.link_id ? linkRow(linkById.get(i.link_id)) : null;
  return { ...i, list: listShallow(listById.get(i.list_id)), link, photos: [] };
}
function listRow(l) {
  const its = F.items.filter((i) => i.list_id === l.id).map(itemRow).sort((a, b) => a.name.localeCompare(b.name));
  return { ...listShallow(l), items: its };
}
function categoryRow(c) {
  const ls = F.lists.filter((l) => l.category_id === c.id).map(listRow).sort((a, b) => a.name.localeCompare(b.name));
  return { ...c, lists: ls };
}
const TABLES = {
  items: () => F.items.map(itemRow),
  lists: () => F.lists.map(listRow),
  categories: () => F.categories.map(categoryRow).sort((a, b) => a.name.localeCompare(b.name)),
  links: () => F.links.map(linkRow),
  link_overview: () => F.links.map(linkRow),
  list_shares: () => [],
  list_share_recipients: () => [],
  post_shares: () => [],
  item_photos: () => [],
  link_feedback: () => [],
  profiles: () => [{ user_id: F.USER_ID, display_name: 'Alex' }],
};

const get = (obj, dotted) => dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
function parseVal(v) {
  if (v === 'null') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v;
}
function test(row, field, expr) {
  const neg = expr.startsWith('not.');
  const e = neg ? expr.slice(4) : expr;
  const dot = e.indexOf('.');
  const op = e.slice(0, dot);
  const raw = e.slice(dot + 1);
  const val = get(row, field);
  let ok;
  if (op === 'eq') ok = String(val) === raw;
  else if (op === 'neq') ok = String(val) !== raw;
  else if (op === 'is') ok = val === parseVal(raw) || (raw === 'null' && val === undefined);
  else if (op === 'in') ok = raw.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, '')).includes(String(val));
  else if (op === 'ilike' || op === 'like') {
    const re = new RegExp(`^${raw.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/[*%]/g, '.*')}$`, 'i');
    ok = re.test(String(val ?? ''));
  } else ok = true;
  return neg ? !ok : ok;
}
const SKIP = new Set(['select', 'order', 'limit', 'offset', 'or', 'and', 'on_conflict', 'columns']);

function queryTable(table, params) {
  let rows = TABLES[table] ? TABLES[table]() : null;
  if (!rows) return null;
  // Home's "needs you" query: nothing is waiting.
  if (table === 'link_overview' && params.get('or')) rows = [];
  for (const [k, v] of params) {
    if (SKIP.has(k) || k.endsWith('.order') || k.endsWith('.limit')) continue;
    rows = rows.filter((r) => test(r, k, v));
  }
  const order = params.get('order');
  if (order) {
    const [col, dir] = order.split(',')[0].split('.');
    rows = [...rows].sort((a, b) => String(a[col] ?? '').localeCompare(String(b[col] ?? '')) * (dir === 'desc' ? -1 : 1));
  }
  const limit = params.get('limit');
  if (limit) rows = rows.slice(0, Number(limit));
  return rows;
}

// ---------- auth ----------
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const EXP = 4102444800; // 2100-01-01
const ACCESS = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({
  sub: F.USER_ID,
  email: F.USER_EMAIL,
  role: 'authenticated',
  aud: 'authenticated',
  exp: EXP,
  iat: 1765000000,
  session_id: 'fixture-session',
})}.c2lnbmF0dXJl`;
const USER = {
  id: F.USER_ID,
  aud: 'authenticated',
  role: 'authenticated',
  email: F.USER_EMAIL,
  email_confirmed_at: '2026-10-01T12:00:00Z',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: {},
  identities: [],
  created_at: '2026-10-01T12:00:00Z',
  updated_at: '2026-12-01T12:00:00Z',
};
const SESSION = {
  access_token: ACCESS,
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: EXP,
  refresh_token: 'fixture-refresh-token',
  user: USER,
};

// ---------- request handler ----------
const unhandled = [];
async function handle(route) {
  const req = route.request();
  const url = new URL(req.url());
  const p = url.pathname;
  const method = req.method();
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': '*',
    'access-control-expose-headers': 'content-range, x-supabase-api-version',
  };
  const json = (body, status = 200, extra = {}) =>
    route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });

  if (p.startsWith('/auth/v1/')) {
    if (p === '/auth/v1/user') return json(USER);
    if (p === '/auth/v1/token') return json(SESSION);
    if (p === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });
    unhandled.push(`${method} ${p}${url.search}`);
    return json({});
  }
  if (p.startsWith('/rest/v1/rpc/')) {
    const fn = p.slice('/rest/v1/rpc/'.length);
    const body = req.postDataJSON?.() ?? {};
    switch (fn) {
      case 'my_plan':
        return json(F.plan);
      case 'get_shared_with_me':
        return json(F.sharedWithMe);
      case 'get_shared_list':
        return json(body.p_token === F.SHARED_TOKEN ? F.sharedList : null);
      case 'mark_shares_seen':
        return json(null);
      case 'is_admin':
        return json(false);
      default:
        unhandled.push(`RPC ${fn} ${JSON.stringify(body)}`);
        return json(null);
    }
  }
  if (p.startsWith('/rest/v1/')) {
    const table = p.slice('/rest/v1/'.length);
    if (method !== 'GET' && method !== 'HEAD') {
      unhandled.push(`${method} ${table}${url.search}`);
      return json([], method === 'POST' ? 201 : 200);
    }
    const rows = queryTable(table, url.searchParams);
    if (!rows) {
      unhandled.push(`GET ${table}${url.search}`);
      return json([]);
    }
    const accept = req.headers()['accept'] ?? '';
    const extra = { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' };
    if (accept.includes('vnd.pgrst.object')) {
      if (rows.length !== 1) {
        unhandled.push(`SINGLE miss ${table}${url.search} -> ${rows.length}`);
        return json({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, 406);
      }
      return json(rows[0], 200, extra);
    }
    return json(rows, 200, extra);
  }
  if (p.startsWith('/functions/v1/')) {
    const fn = p.slice('/functions/v1/'.length);
    if (fn === 'place-details') return json({ updated: 0 });
    unhandled.push(`FN ${fn}`);
    return json({});
  }
  unhandled.push(`${method} ${p}${url.search}`);
  return json({});
}

// ---------- screens ----------
const STORAGE = {
  'sb-mock-auth-token': JSON.stringify(SESSION),
  [`stashtag.tutorialSeen.${F.USER_ID}`]: '1',
  'stashtag.shopping-list': JSON.stringify({ ids: [], checked: [] }),
};
const R = F.ids;
const itemId = (name) => F.items.find((i) => i.name === name).id;
const gochujang = itemId(F.names.GOCHUJANG);
const orzo = itemId(F.names.ORZO);

const SCREENS = [
  { name: 'home', path: '/' },
  {
    name: 'home-recent',
    path: '/',
    after: async (page) => {
      await page.evaluate(() => {
        const head = [...document.querySelectorAll('[role="heading"]')].find((e) => e.textContent === 'Try this week');
        let sc = head.parentElement;
        while (sc && !(sc.scrollHeight > sc.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
        const top = head.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
        sc.scrollTop = top - 24;
      });
      await page.waitForTimeout(500);
    },
  },
  { name: 'list', path: `/list/${R.L_REST}` },
  {
    name: 'map',
    path: `/list/${R.L_REST}`,
    after: async (page) => {
      await page.getByRole('button', { name: 'Open full-screen map' }).first().click();
      await page.waitForTimeout(800);
    },
  },
  { name: 'recipe', path: `/recipe/${gochujang}`, storage: { 'stashtag.shopping-list': JSON.stringify({ ids: [], checked: [] }) } },
  { name: 'shared', path: `/s/${F.SHARED_TOKEN}` },
  { name: 'shared-with-me', path: '/shared' },
  {
    name: 'shopping',
    path: '/shopping-list',
    storage: { 'stashtag.shopping-list': JSON.stringify({ ids: [gochujang, orzo], checked: [] }) },
  },
  { name: 'sources', path: `/card/${F.links[1].id}` },
];

const HIDE_CSS = `
  * { scrollbar-width: none !important; }
  *::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
  * { caret-color: transparent !important; }
`;

async function main() {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const tileLog = new Set();
  try {
    for (const scheme of ['light', 'dark']) {
      for (const s of SCREENS) {
        if (only.length && !only.includes(s.name)) continue;
        const context = await browser.newContext({
          viewport: { width: 390, height: Number(process.env.TALL || 844) },
          deviceScaleFactor: 2,
          isMobile: true,
          hasTouch: true,
          colorScheme: scheme,
          locale: 'en-US',
          timezoneId: 'America/Denver',
          geolocation: { latitude: 39.7547, longitude: -104.9962 },
          permissions: ['geolocation'],
          userAgent:
            'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
        });
        await context.addInitScript((kv) => {
          for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v);
        }, { ...STORAGE, ...(s.storage ?? {}) });
        const page = await context.newPage();
        await page.clock.setSystemTime(F.NOW);
        await page.route(`${SUPA}/**`, handle);
        await page.routeWebSocket(/mock\.supabase\.co/, () => {});
        await page.route(/tile\.openstreetmap\.org/, (route) => {
          tileLog.add(route.request().url());
          return route.continue();
        });
        // Anything else off-box is blocked, so nothing reaches a real backend.
        await page.route(/^https?:\/\/(?!127\.0\.0\.1|mock\.supabase\.co|tile\.openstreetmap\.org)/, (route) => {
          unhandled.push(`BLOCKED ${route.request().url()}`);
          return route.abort();
        });
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

        await page.goto(base + s.path, { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: HIDE_CSS });
        // Web-only glitch: the header's right button (Edit) sits flush against the screen edge. Inset it like iOS does.
        await page.evaluate(() => {
          for (const el of document.querySelectorAll('div,span')) {
            if (el.childElementCount === 0 && el.textContent === 'Edit') {
              const btn = el.closest('[role="button"]');
              if (btn) btn.style.marginRight = '16px';
            }
          }
        });
        await page.waitForTimeout(1200);
        if (s.after) await s.after(page);
        await page.waitForLoadState('networkidle');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(700);
        const file = path.join(OUT, `${s.name}-${scheme}.png`);
        await page.screenshot({ path: file });
        const text = await page.evaluate(() => document.body.innerText);
        if (/mock/i.test(text)) console.warn(`!! "mock" text on ${s.name}`);
        console.log(`${s.name}-${scheme}: saved${errors.length ? `; errors: ${errors.slice(0, 3).join(' | ')}` : ''}`);
        await context.close();
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`tiles fetched: ${tileLog.size}`);
  if (unhandled.length) console.log('unhandled:\n  ' + [...new Set(unhandled)].join('\n  '));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
