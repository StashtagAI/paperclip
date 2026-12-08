#!/usr/bin/env node
// Checks a built dist/ (run `npm run check`): the things a copy or colour edit could quietly break.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as content from './src/content.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const read = (path) => readFileSync(join(root, 'dist', path), 'utf8');
const config = JSON.parse(readFileSync(join(root, 'site.config.json'), 'utf8'));
const failures = [];
const check = (ok, message) => ok || failures.push(message);
const decode = (s) =>
  s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]);

const html = read('index.html');

// One h1 per page, and every page has a title, description and canonical (404 excepted).
for (const path of ['index.html', ...content.legalPages.map((p) => `${p.slug}/index.html`)]) {
  const page = read(path);
  check((page.match(/<h1[\s>]/g) ?? []).length === 1, `${path}: expected exactly one <h1>`);
  check(/<title>[^<]+<\/title>/.test(page), `${path}: missing <title>`);
  check(/<meta name="description" content="[^"]+">/.test(page), `${path}: missing meta description`);
  check(/<link rel="canonical" href="https:\/\/[^"]+">/.test(page), `${path}: missing canonical`);
  check(!/href=""/.test(page), `${path}: empty href`);
  // HAN-128: Cloudflare Pages injects the Web Analytics beacon at deploy; a CSP that blocks it silently counts nothing.
  check(/script-src [^;"]*https:\/\/static\.cloudflareinsights\.com[;"]/.test(page), `${path}: CSP blocks the Web Analytics beacon`);
  check(/connect-src [^;"]*https:\/\/cloudflareinsights\.com[;"]/.test(page), `${path}: CSP blocks Web Analytics reporting`);
}

// JSON-LD parses, and the FAQPage matches the visible FAQ word for word.
const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) =>
  JSON.parse(m[1]),
);
const graph = blocks.flatMap((b) => b['@graph'] ?? [b]);
for (const type of ['Organization', 'WebSite', 'MobileApplication', 'FAQPage']) {
  check(graph.some((n) => n['@type'] === type), `JSON-LD: missing ${type}`);
}
const app = graph.find((n) => n['@type'] === 'MobileApplication');
check(app?.offers?.price === '0', 'JSON-LD: MobileApplication offer price should be 0');
const faqLd = graph.find((n) => n['@type'] === 'FAQPage')?.mainEntity ?? [];
const faqHtml = [...html.matchAll(/<details><summary>([^<]*)<\/summary><p>([^<]*)<\/p><\/details>/g)].map((m) => [
  decode(m[1]),
  decode(m[2]),
]);
check(faqHtml.length === content.faq.length, `FAQ: ${faqHtml.length} visible Q&As, expected ${content.faq.length}`);
faqHtml.forEach(([q, a], i) => {
  check(faqLd[i]?.name === q && faqLd[i]?.acceptedAnswer?.text === a, `FAQ ${i + 1}: JSON-LD differs from the page`);
});

// Store links: no link until the listing exists; the smart banner only with an App Store ID.
check(
  config.appStore.url ? html.includes(`href="${config.appStore.url}"`) : !/apps\.apple\.com/.test(html),
  'App Store link does not match site.config.json',
);
check(
  config.googlePlay.url ? html.includes(`href="${config.googlePlay.url}"`) : !/play\.google\.com/.test(html),
  'Google Play link does not match site.config.json',
);
check(html.includes('apple-itunes-app') === Boolean(config.appStore.appId), 'Smart app banner does not match appId');

// Waitlist (HAN-100): a plain POST form in place of each missing listing, allowed by the CSP, landing on pages that
// exist; gone once both listings are live.
const waitlistOn = !config.appStore.url || !config.googlePlay.url;
const forms = [...html.matchAll(/<form class="waitlist"[^>]*action="([^"]+)"[\s\S]*?<\/form>/g)];
check(forms.length === (waitlistOn ? 2 : 0), `waitlist: ${forms.length} forms on the home page, expected ${waitlistOn ? 2 : 0}`);
for (const [form, action] of forms) {
  const fn = new URL(decode(action));
  check(fn.href === (process.env.WAITLIST_ENDPOINT || config.waitlist.endpoint), 'waitlist: form action is not waitlist.endpoint');
  check(/method="post"/.test(form), 'waitlist: form must be method="post" so it works without JavaScript');
  check(/<label for="([^"]+)">[^<]+<\/label>\s*<input id="\1" type="email" name="email" required/.test(form),
    'waitlist: email field needs a label, type="email" and required');
  check(/<div class="hp"><label>[^<]+<input type="text" name="website" tabindex="-1"/.test(form), 'waitlist: honeypot missing');
  check(!/name="(platform|email)"[^>]*\bvalue="[^"]*"[^>]*type="radio"/.test(form), 'waitlist: no platform preselected in HTML');
  check(new RegExp(`form-action 'self' ${fn.origin}[;"]`).test(html), 'waitlist: CSP form-action does not allow the function');
  check(new RegExp(`connect-src 'self' ${fn.origin}[ ;]`).test(html), 'waitlist: CSP connect-src does not allow the function');
  const pending = [!config.appStore.url && 'ios', !config.googlePlay.url && 'android'].filter(Boolean);
  for (const p of ['ios', 'android']) {
    check(form.includes(`value="${p}"`) === pending.includes(p), `waitlist: platform "${p}" offered while its listing is ${pending.includes(p) ? 'missing' : 'live'}`);
  }
}
for (const path of ['waitlist/thanks/index.html', 'waitlist/try-again/index.html']) {
  check(existsSync(join(root, 'dist', path)) === waitlistOn, `${path}: ${waitlistOn ? 'missing' : 'should not be built'}`);
  if (waitlistOn) check(read(path).includes('<meta name="robots" content="noindex">'), `${path}: should be noindex`);
}
check(!read('sitemap.xml').includes('waitlist/'), 'sitemap.xml: lists a waitlist page');
check(!waitlistOn || /coming soon\. Join the launch waitlist at https:\/\/\S+#waitlist/.test(read('llms.txt')),
  'llms.txt: missing the waitlist line');
check(!waitlistOn || content.faq.some(({ a }) => /waitlist/.test(a)), 'FAQ: no answer mentions the waitlist');
check(!waitlistOn || /waitlist/i.test(read('privacy/index.html')), 'privacy: does not mention the launch waitlist');

// No unfilled email placeholder from ../legal reaches the site (HAN-107): the waitlist removal route must be real.
for (const path of readdirSync(join(root, 'dist'), { recursive: true }).filter((f) => /\.(html|txt|xml)$/.test(f))) {
  const tokens = decode(read(path)).match(/\[[A-Z ]*EMAIL\]/g);
  check(!tokens, `${path}: unfilled placeholder ${[...new Set(tokens ?? [])].join(', ')}`);
}
check(read('privacy/index.html').includes(`href="mailto:${config.contactEmail}"`), 'privacy: no mailto link to contactEmail');

// Cloudflare Email Obfuscation swaps addresses for "[email protected]" and a decoder script our CSP blocks (HAN-138):
// every address in a page body must sit inside <!--email_off-->, which Cloudflare leaves alone.
for (const path of readdirSync(join(root, 'dist'), { recursive: true }).filter((f) => f.endsWith('.html'))) {
  const body = read(path).split('<body>')[1] ?? '';
  const outside = body.replace(/<!--email_off-->[\s\S]*?<!--\/email_off-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '');
  check(!/[^\s@<>"]+@[^\s@<>"]+\.[a-z]/i.test(outside), `${path}: email address outside <!--email_off-->`);
}

// robots.txt allows the AI crawlers by name and points at the sitemap.
const robots = read('robots.txt');
for (const bot of ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User',
  'PerplexityBot', 'Google-Extended', 'Applebot-Extended', 'CCBot', 'Bingbot']) {
  check(new RegExp(`User-agent: ${bot}\\nAllow: /`).test(robots), `robots.txt: ${bot} not allowed`);
}
check(robots.includes(`Sitemap: ${new URL('sitemap.xml', config.siteUrl).href}`), 'robots.txt: missing Sitemap');
check(content.faq.every(({ q }) => read('llms.txt').includes(q)), 'llms.txt: missing FAQ questions');

// Category names match the app's, so a rename there (Trips → Travel) can't leave stale copy or alt text here.
const appTypes = join(root, '..', 'src', 'lib', 'types.ts');
if (existsSync(appTypes)) {
  const block = readFileSync(appTypes, 'utf8').match(/KIND_LABELS[^{]*\{([^}]*)\}/)?.[1] ?? '';
  const appLabels = [...block.matchAll(/:\s*'([^']+)'/g)].map((m) => m[1]);
  check(
    appLabels.join('|') === content.categories.join('|'),
    `content.categories (${content.categories.join(', ')}) differs from the app's KIND_LABELS (${appLabels.join(', ')})`,
  );
}
const sitePages = readdirSync(join(root, 'dist'), { recursive: true }).filter((f) => /\.(html|txt|xml)$/.test(f));
for (const name of content.retiredCategories) {
  const word = new RegExp(`\\b${name}\\b`);
  for (const path of sitePages) check(!word.test(decode(read(path))), `${path}: uses retired category "${name}"`);
}

// Screenshots (HAN-196): every image has alt text and a size (no layout shift), every file it names exists, and only
// the hero loads eagerly.
const imgs = [...html.split('<main')[1].matchAll(/<img ([^>]*)>/g)].map((m) => m[1]);
check(imgs.length === content.features.length + 1, `home: ${imgs.length} screenshots, expected ${content.features.length + 1}`);
imgs.forEach((img, i) => {
  check(/\balt="[^"]{20,}"/.test(img), `home: screenshot ${i + 1} needs real alt text`);
  check(/\bwidth="\d+" height="\d+"/.test(img), `home: screenshot ${i + 1} needs width and height`);
  check(i === 0 ? /fetchpriority="high"/.test(img) : /loading="lazy"/.test(img), `home: screenshot ${i + 1} loading`);
});
for (const [, file] of html.matchAll(/(\/assets\/shots\/[\w-]+\.(?:avif|webp))/g)) {
  check(existsSync(join(root, 'dist', file)), `home: ${file} is missing`);
}

// The comparison is a real table: a caption, column and row headers, and one cell per column in every row.
const table = html.match(/<table class="compare">[\s\S]*?<\/table>/)?.[0] ?? '';
check(/<caption[^>]*>[^<]+<\/caption>/.test(table), 'compare: table needs a <caption>');
check((table.match(/<th scope="col"/g) ?? []).length === content.compare.columns.length, 'compare: column headers');
const tableRows = [...table.matchAll(/<tr><th scope="row">[\s\S]*?<\/tr>/g)].map((m) => m[0]);
check(tableRows.length >= 5 && tableRows.length <= 7, `compare: ${tableRows.length} rows, expected 5 to 7`);
for (const row of tableRows) {
  check((row.match(/<td/g) ?? []).length === content.compare.columns.length, 'compare: a row is missing a cell');
}

// Never show a Premium price before the board confirms it (docs/premium.md). Prices come from the store at launch.
check(!/[$€£]\s?\d/.test(decode(html.split('<main')[1])), 'home: shows a price; Premium is not on sale yet');

// Text contrast ≥ 4.5:1 in every colour scheme the stylesheet defines.
const css = readFileSync(join(root, 'src', 'styles.css'), 'utf8');
const vars = (selector) => {
  // The first "}" after the selector closes its :root block (media queries wrap a single :root).
  const start = css.indexOf(selector);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
};
const light = vars(':root {');
const dark = { ...light, ...vars('@media (prefers-color-scheme: dark) {') };
const schemes = {
  light,
  dark,
  'light, more contrast': { ...light, ...vars('@media (prefers-contrast: more) {') },
  'dark, more contrast': { ...dark, ...vars('@media (prefers-contrast: more) and (prefers-color-scheme: dark) {') },
};
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const textPairs = [
  ['text', 'bg'], ['text', 'bg-alt'], ['muted', 'bg'], ['muted', 'bg-alt'], ['link', 'bg'], ['link', 'bg-alt'],
  ['store-text', 'store-bg'],
  // Section tints (HAN-196) carry body text, muted text and links.
  ...['tint-eats', 'tint-travel', 'tint-recipes', 'tint-do'].flatMap((t) => [['text', t], ['muted', t], ['link', t]]),
];
for (const [name, v] of Object.entries(schemes)) {
  for (const [fg, bg] of textPairs) {
    const r = ratio(v[fg], v[bg]);
    check(r >= 4.5, `${name}: --${fg} on --${bg} is ${r.toFixed(2)}:1, needs 4.5:1`);
  }
  // Non-text: the waitlist field border (--outline), the outlined store button's border and the focus ring need 3:1.
  for (const [fg, bg] of [['outline', 'bg'], ['outline', 'bg-alt'], ['store-bg', 'bg'], ['focus', 'bg'], ['focus', 'bg-alt']]) {
    const r = ratio(v[fg], v[bg]);
    check(r >= 3, `${name}: --${fg} on --${bg} is ${r.toFixed(2)}:1, needs 3:1`);
  }
}

// Shared links (HAN-178): the files iOS and Android fetch to trust the app, and the page for /p/<token> and /s/<token>.
const parse = (path) => {
  try {
    return JSON.parse(read(path));
  } catch {
    return null;
  }
};
check(parse('.well-known/apple-app-site-association')?.applinks, '.well-known/apple-app-site-association: missing or not JSON');
check(Array.isArray(parse('.well-known/assetlinks.json')), '.well-known/assetlinks.json: missing or not a JSON array');
check(/^\/\.well-known\/apple-app-site-association\n\s+Content-Type: application\/json$/m.test(read('_headers')),
  '_headers: apple-app-site-association must be served as application/json');
for (const kind of ['p', 's']) {
  const page = read(`${kind}/index.html`);
  check(new RegExp(`^/${kind}/:token /${kind}/ 200$`, 'm').test(read('_redirects')), `_redirects: /${kind}/<token> must serve /${kind}/ (200, no redirect)`);
  check((page.match(/<h1[\s>]/g) ?? []).length === 1, `${kind}/index.html: expected exactly one <h1>`);
  check(page.includes('<meta name="robots" content="noindex">'), `${kind}/index.html: must be noindex`);
  check(/<a class="store" href="[a-z]+:\/\/" data-open-app>/.test(page), `${kind}/index.html: missing the Open in app link`);
}

if (failures.length) {
  console.error(`✗ ${failures.length} check(s) failed:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('✓ landing checks passed');
