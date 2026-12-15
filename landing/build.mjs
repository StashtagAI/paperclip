#!/usr/bin/env node
// Builds the static landing site into dist/. No dependencies: needs Node 18+ only.
//
//   node build.mjs
//
// Reads site.config.json (domain, contact email, store links) and src/content.mjs (all copy), renders every page
// with its CSS and script inlined, and writes robots.txt, sitemap.xml, llms.txt and llms-full.txt from the same data.
// public/ is copied into dist/ unchanged.

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as content from './src/content.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const legalDir = join(root, '..', 'legal');

const config = JSON.parse(readFileSync(join(root, 'site.config.json'), 'utf8'));
const site = new URL(config.siteUrl);
if (site.protocol !== 'https:' || site.pathname !== '/') throw new Error('siteUrl must be an https origin ending in /');
for (const [key, store] of [['appStore', config.appStore], ['googlePlay', config.googlePlay]]) {
  if (store.url && !/^https:\/\//.test(store.url)) throw new Error(`${key}.url must be an https URL or empty`);
}

const abs = (path = '') => new URL(path, site).href;
const ios = config.appStore.url ? config.appStore : null;
const android = config.googlePlay.url ? config.googlePlay : null;

// The launch waitlist (HAN-100) replaces each store button that has no listing yet. WAITLIST_ENDPOINT overrides the
// configured edge function URL for a local test build.
const waitlistOn = !ios || !android;
const endpoint = waitlistOn ? new URL(process.env.WAITLIST_ENDPOINT || config.waitlist?.endpoint || 'about:blank') : null;
if (endpoint && !(endpoint.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(endpoint.hostname))) {
  throw new Error('waitlist.endpoint must be the https URL of the waitlist edge function while a store link is empty');
}
const css = readFileSync(join(root, 'src', 'styles.css'), 'utf8').trim();
const js = readFileSync(join(root, 'src', 'platform.js'), 'utf8').trim();
// Runs in <head> before first paint, so the phone menu is collapsed from the start (no layout shift). Without
// JavaScript the class never appears and the nav links simply stay on show.
const headJs = "document.documentElement.classList.add('js')";
const year = new Date().getFullYear();

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sha256 = (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
// Stops a "</script>" inside a string from closing the JSON-LD block.
const jsonLd = (data) => JSON.stringify(data, null, 2).replace(/</g, '\\u003c');

// ---------------------------------------------------------------------------------------------------------------
// Store buttons

/** One store button, for a listing that exists. */
const storeButton = (store, platform, name) =>
  `<li data-platform="${platform}"><a class="store" href="${esc(store.url)}"><span class="store-small">Download on</span> <span class="store-name">${name}</span></a></li>`;

/**
 * The waitlist form. A plain POST to the edge function, which redirects to /waitlist/thanks/ or /waitlist/try-again/;
 * platform.js submits it inline instead. `id` keeps the ids unique when a page has two forms.
 */
function waitlistForm(id) {
  const w = content.waitlist;
  const ids = { email: `${id}-email`, msg: `${id}-msg`, note: `${id}-note` };
  // With one store live the platform is known; with neither, the visitor can say which phone (platform.js guesses).
  const platform = !ios && !android
    ? `<fieldset class="platforms">
                <legend>${esc(w.platformLegend)}</legend>
                <label><input type="radio" name="platform" value="ios"> iPhone</label>
                <label><input type="radio" name="platform" value="android"> Android</label>
              </fieldset>`
    : `<input type="hidden" name="platform" value="${ios ? 'android' : 'ios'}">`;
  const messages = ['sending', 'done', 'invalid', 'limited', 'failed'].map((k) => `data-${k}="${esc(w[k])}"`).join(' ');
  // The hero form is the #waitlist that llms.txt points to.
  return `<form class="waitlist"${id === 'hero' ? ' id="waitlist"' : ''} method="post" action="${esc(endpoint.href)}" ${messages}>
            <p class="waitlist-intro">${esc(w.intro)}</p>
            <input type="hidden" name="source" value="${id}">
            <div class="waitlist-fields">
              <div class="field">
                <label for="${ids.email}">${esc(w.emailLabel)}</label>
                <input id="${ids.email}" type="email" name="email" required maxlength="254" autocomplete="email"
                  autocapitalize="off" spellcheck="false" aria-describedby="${ids.note} ${ids.msg}">
              </div>
              ${platform}
              <div class="hp"><label>Leave this empty <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
              <button type="submit">${esc(w.submit)}</button>
              <p class="waitlist-note" id="${ids.note}">${esc(w.note)} <a href="/privacy/">Privacy Policy</a></p>
            </div>
            <p class="waitlist-msg" id="${ids.msg}" role="status" tabindex="-1"></p>
          </form>`;
}

/** Store buttons for the live listings, and the waitlist form for the rest. */
const stores = (label, id) => {
  const live = [ios && storeButton(ios, 'ios', 'App Store'), android && storeButton(android, 'android', 'Google Play')].filter(Boolean);
  return [
    live.length ? `<ul class="stores" aria-label="${esc(label)}">\n          ${live.join('\n          ')}\n        </ul>` : '',
    waitlistOn ? waitlistForm(id) : '',
  ].filter(Boolean).join('\n          ');
};

// ---------------------------------------------------------------------------------------------------------------
// Structured data

const org = { '@id': abs('#organization') };
const appDownloadUrls = [ios?.url, android?.url].filter(Boolean);

const structuredData = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      ...org,
      name: config.name,
      url: abs(),
      logo: { '@type': 'ImageObject', url: abs('assets/icon-512.png'), width: 512, height: 512 },
      email: config.contactEmail,
      contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: config.contactEmail },
      ...(appDownloadUrls.length ? { sameAs: appDownloadUrls } : {}),
    },
    {
      '@type': 'WebSite',
      '@id': abs('#website'),
      url: abs(),
      name: config.name,
      description: content.description,
      inLanguage: 'en',
      publisher: org,
    },
    {
      '@type': 'MobileApplication',
      '@id': abs('#app'),
      name: config.name,
      description: content.valueProp,
      url: abs(),
      image: abs('assets/og.png'),
      operatingSystem: 'iOS, Android',
      applicationCategory: 'LifestyleApplication',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      publisher: org,
      ...(appDownloadUrls.length ? { downloadUrl: appDownloadUrls, installUrl: appDownloadUrls } : {}),
    },
    {
      '@type': 'FAQPage',
      '@id': abs('#faq'),
      url: abs(),
      isPartOf: { '@id': abs('#website') },
      mainEntity: content.faq.map(({ q, a }) => ({
        '@type': 'Question',
        name: q,
        acceptedAnswer: { '@type': 'Answer', text: a },
      })),
    },
  ],
};

// ---------------------------------------------------------------------------------------------------------------
// Page shell

const OG_ALT = `${config.name}: save Instagram, TikTok and Pinterest posts, get organized lists. Shown beside the app's home screen.`;

// Cookie-free page-view counting, turned on in the Pages project (Metrics › Web Analytics); see README › Analytics.
const CF_ANALYTICS = { script: 'https://static.cloudflareinsights.com', connect: 'https://cloudflareinsights.com' };

// The nav's call to action: the first live store, or the hero's waitlist form while neither listing is live.
const navCta = ios || android
  ? { href: (ios ?? android).url, label: content.nav.download }
  : { href: '/#waitlist', label: content.nav.waitlist };

/** Sticky site header. Section links are in-page on the home page and point back to it from everywhere else. */
function header(home) {
  const n = content.nav;
  return `<header class="site-header">
      <div class="wrap nav-bar">
        <a class="brand" href="/"><img src="/assets/icon-96.png" alt="" width="32" height="32">${esc(config.name)}</a>
        <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="nav-links">${esc(n.menu)}</button>
        <nav class="nav" id="nav-links" aria-label="${esc(n.label)}">
          <ul class="nav-links">
            ${n.links.map((l) => `<li><a href="${home ? '' : '/'}${l.href}">${esc(l.label)}</a></li>`).join('\n            ')}
          </ul>
          <a class="nav-cta" href="${esc(home && navCta.href === '/#waitlist' ? '#waitlist' : navCta.href)}">${esc(navCta.label)}</a>
        </nav>
      </div>
    </header>`;
}

// platform.js runs on every page: it opens and closes the phone menu that headJs collapses.
function page({ path, title, description, main, structured = null, script = true, form = false, index = true }) {
  const url = abs(path);
  const csp = [
    "default-src 'none'",
    "img-src 'self'",
    // Same origin, so in-page tools such as Lighthouse can read robots.txt and llms.txt, plus the waitlist function
    // and Cloudflare Web Analytics' beacon reporting a page view (HAN-128).
    `connect-src 'self'${form && script ? ` ${endpoint.origin}` : ''} ${CF_ANALYTICS.connect}`,
    `style-src ${sha256(css)}`,
    // Cloudflare Pages adds its Web Analytics beacon (an external script, nothing inline) to every page at deploy time.
    `script-src ${sha256(headJs)}${script ? ` ${sha256(js)}` : ''} ${CF_ANALYTICS.script}`,
    "base-uri 'none'",
    // 'self' as well: the function answers a plain form post with a redirect back to this site.
    form ? `form-action 'self' ${endpoint.origin}` : "form-action 'none'",
  ].join('; ');
  const smartBanner =
    path === '' && ios?.appId ? `\n    <meta name="apple-itunes-app" content="app-id=${esc(ios.appId)}">` : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}">
    ${index ? `<link rel="canonical" href="${url}">\n    <meta name="robots" content="index, follow, max-image-preview:large">` : '<meta name="robots" content="noindex">'}
    <meta name="color-scheme" content="light dark">
    <meta name="theme-color" content="#F4F9FF" media="(prefers-color-scheme: light)">
    <meta name="theme-color" content="#0A1420" media="(prefers-color-scheme: dark)">${smartBanner}
    <link rel="icon" href="/favicon.ico" sizes="32x32">
    <link rel="icon" href="/assets/icon-192.png" type="image/png" sizes="192x192">
    <link rel="apple-touch-icon" href="/apple-touch-icon.png">
    <link rel="alternate" type="text/plain" href="/llms.txt" title="LLM-readable summary">
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="${esc(config.name)}">
    <meta property="og:url" content="${url}">
    <meta property="og:title" content="${esc(title)}">
    <meta property="og:description" content="${esc(description)}">
    <meta property="og:image" content="${abs('assets/og.png')}">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:image:alt" content="${esc(OG_ALT)}">
    <meta property="og:locale" content="en_US">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${esc(title)}">
    <meta name="twitter:description" content="${esc(description)}">
    <meta name="twitter:image" content="${abs('assets/og.png')}">
    <meta name="twitter:image:alt" content="${esc(OG_ALT)}">
    <script>${headJs}</script>
    <style>${css}</style>${
      structured ? `\n    <script type="application/ld+json">\n${jsonLd(structured)}\n    </script>` : ''
    }
  </head>
  <body>
    <!--email_off-->
    <a class="skip" href="#main">Skip to content</a>
    ${header(path === '')}
    <main id="main">
${main}
    </main>
    <footer class="site-footer">
      <div class="wrap">
        <nav aria-label="Legal and support">
          <ul class="footer-links">
            ${content.legalPages.map((p) => `<li><a href="/${p.slug}/">${esc(p.label)}</a></li>`).join('\n            ')}
            <li><a href="mailto:${esc(config.contactEmail)}">${esc(config.contactEmail)}</a></li>
          </ul>
        </nav>
        <p>© ${year} ${esc(config.name)}</p>
      </div>
    </footer>
    <!--/email_off-->${script ? `\n    <script>${js}</script>` : ''}
  </body>
</html>
`;
}

// ---------------------------------------------------------------------------------------------------------------
// Home page

// A heading's trailing emoji is decoration: screen readers would read its name ("sparkles"), so it is hidden from them
// and left out of the JSON-LD and llms.txt.
const EMOJI = /\s*([\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}][\p{Extended_Pictographic}️‍]*)\s*$/u;
const plain = (text) => text.replace(EMOJI, '');
const headline = (text) => {
  const emoji = text.match(EMOJI)?.[1];
  return emoji ? `${esc(plain(text))} <span class="emoji" aria-hidden="true">${emoji}</span>` : esc(text);
};

// App screenshots (HAN-196): public/assets/shots/<name>-<light|dark>-<300|600>.<avif|webp>, made by og/shots.mjs.
const SHOT = { width: 300, height: 649 };
const shotSizes = '(min-width: 48rem) 300px, min(300px, 72vw)';
const shotSet = (name, scheme, ext) =>
  [300, 600].map((w) => `/assets/shots/${name}-${scheme}-${w}.${ext} ${w}w`).join(', ');
function screenshot(name, alt, { hero = false } = {}) {
  const sources = ['dark', 'light'].flatMap((scheme) =>
    ['avif', 'webp'].map((ext) =>
      `<source type="image/${ext}" srcset="${shotSet(name, scheme, ext)}" sizes="${shotSizes}"${scheme === 'dark' ? ' media="(prefers-color-scheme: dark)"' : ''}>`,
    ),
  );
  const loading = hero ? 'fetchpriority="high"' : 'loading="lazy" decoding="async"';
  return `<picture class="phone">
              ${sources.join('\n              ')}
              <img src="/assets/shots/${name}-light-600.webp" width="${SHOT.width}" height="${SHOT.height}" ${loading}
                alt="${esc(alt)}">
            </picture>`;
}

const yes = (cell) => /^Yes\b/.test(cell);
const compareCell = (cell, us) =>
  `<td${us ? ' class="us"' : ''}><span class="mark" aria-hidden="true">${yes(cell) ? '✓' : cell === 'No' ? '✕' : '~'}</span> ${esc(cell)}</td>`;

const home = `      <section class="hero" aria-labelledby="hero-title">
        <div class="wrap hero-grid">
          <div class="hero-copy">
            <h1 id="hero-title">${esc(content.tagline)}</h1>
            <p class="lede">${esc(content.valueProp)}</p>
            ${stores(`Get ${config.name}`, 'hero')}
            <ul class="trust" aria-label="At a glance">
              ${content.trust.map((t) => `<li>${esc(t)}</li>`).join('\n              ')}
            </ul>
          </div>
          ${screenshot(content.hero.shot, content.hero.alt, { hero: true })}
        </div>
      </section>

      <section class="section tint-travel" id="how" aria-labelledby="how-title">
        <div class="wrap">
          <h2 id="how-title">${headline(content.headings.how)}</h2>
          <p class="section-intro">${esc(content.headings.howIntro)}</p>
          <ol class="steps">
            ${content.steps
              .map((s) => `<li><span class="step-emoji" aria-hidden="true">${s.emoji}</span><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></li>`)
              .join('\n            ')}
          </ol>
        </div>
      </section>

      <div id="features">
        <h2 class="visually-hidden">${esc(content.headings.features)}</h2>
        ${content.features
          .map(
            (f, i) => `<section class="section feature tint-${f.kind}${i % 2 ? ' feature-flip' : ''}" id="${f.id}" aria-labelledby="${f.id}-title">
          <div class="wrap feature-grid">
            <div class="feature-copy">
              <h3 id="${f.id}-title">${headline(f.title)}</h3>
              <p>${esc(f.text)}</p>
            </div>
            ${screenshot(f.shot, f.alt)}
          </div>
        </section>`,
          )
          .join('\n\n        ')}
      </div>

      <section class="section" id="compare" aria-labelledby="compare-title">
        <div class="wrap">
          <h2 id="compare-title">${headline(content.headings.compare)}</h2>
          <!-- The caption is shown here, outside the sideways-scrolling region, so it wraps on a phone.
               Screen readers get the same words once, from the table's own <caption>. -->
          <p class="section-intro" aria-hidden="true">${esc(content.compare.caption)}</p>
          <div class="table-scroll" role="region" aria-labelledby="compare-caption" tabindex="0">
            <table class="compare">
              <caption id="compare-caption" class="visually-hidden">${esc(content.compare.caption)}</caption>
              <thead>
                <tr><td></td>${content.compare.columns.map((c, i) => `<th scope="col"${i ? '' : ' class="us"'}>${esc(c)}</th>`).join('')}</tr>
              </thead>
              <tbody>
                ${content.compare.rows
                  .map((r) => `<tr><th scope="row">${esc(r.label)}</th>${r.cells.map((c, i) => compareCell(c, i === 0)).join('')}</tr>`)
                  .join('\n                ')}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section class="section tint-do" id="plans" aria-labelledby="plans-title">
        <div class="wrap">
          <h2 id="plans-title">${headline(content.headings.plans)}</h2>
          <p class="section-intro">${esc(content.plans.intro)}</p>
          <ul class="plans">
            ${content.plans.tiers
              .map(
                (t) => `<li class="plan">
              <h3>${esc(t.name)}</h3>
              <p class="plan-price">${esc(t.price)}</p>
              <p class="plan-note">${esc(t.note)}</p>
              <ul class="plan-perks">
                ${t.perks.map((p) => `<li>${esc(p)}</li>`).join('\n                ')}
              </ul>
            </li>`,
              )
              .join('\n            ')}
          </ul>
        </div>
      </section>

      <section class="section" id="faq" aria-labelledby="faq-title">
        <div class="wrap narrow">
          <h2 id="faq-title">${headline(content.headings.faq)}</h2>
          <div class="faq">
            ${content.faq.map(({ q, a }) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n            ')}
          </div>
        </div>
      </section>

      <section class="section cta tint-eats" aria-labelledby="cta-title">
        <div class="wrap">
          <h2 id="cta-title">${headline(content.headings.cta)}</h2>
          <p class="section-intro">${esc(content.headings.ctaText)}</p>
          ${stores(`Get ${config.name}`, 'cta')}
        </div>
      </section>`;

// ---------------------------------------------------------------------------------------------------------------
// Legal pages: a small Markdown subset (headings, paragraphs, lists, bold, italics, links, rules) is all ../legal uses.

const legalSlugs = Object.fromEntries(content.legalPages.map((p) => [p.file, p.slug]));

// ../legal leaves the address as [PRIVACY EMAIL] / [CONTACT EMAIL] (HAN-107); the site fills in config.contactEmail.
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.contactEmail ?? '')) throw new Error('contactEmail must be an email address');
const readLegal = (file) =>
  readFileSync(join(legalDir, file), 'utf8').replace(
    /\[(PRIVACY|CONTACT) EMAIL\]/g,
    `[${config.contactEmail}](mailto:${config.contactEmail})`,
  );

function inline(text) {
  return esc(text)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
      const file = href.replace(/^\.\//, '');
      const target = legalSlugs[file] ? `/${legalSlugs[file]}/` : href;
      return `<a href="${target}">${label}</a>`;
    })
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
}

function markdown(md) {
  const out = [];
  let para = [];
  let list = null;
  const flush = () => {
    // ../legal never soft-wraps prose, so a line break inside a paragraph (e.g. the date lines) is meant.
    if (para.length) out.push(`<p>${para.map(inline).join('<br>\n')}</p>`);
    para = [];
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (const line of md.split('\n')) {
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+\.\s+(.*)$/);
    if (heading) {
      flush();
      // Each legal file has exactly one "#" heading, which becomes the page's only h1.
      out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
    } else if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) {
      flush();
      out.push('<hr>');
    } else if (bullet || numbered) {
      const tag = bullet ? 'ul' : 'ol';
      if (para.length || (list && list.tag !== tag)) flush();
      list ??= { tag, items: [] };
      list.items.push((bullet ?? numbered)[1]);
    } else if (!line.trim()) {
      flush();
    } else if (list && /^\s+/.test(line)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
    } else {
      if (list) flush();
      para.push(line.trim());
    }
  }
  flush();
  return out.join('\n');
}

function legalPage({ file, slug, label }) {
  const md = readLegal(file);
  const html = markdown(md);
  const firstPara = md
    .split('\n')
    .find((l) => l.trim() && !l.startsWith('#') && !l.startsWith('**'))
    ?.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*/g, '');
  return page({
    path: `${slug}/`,
    title: `${label} | ${config.name}`,
    description: firstPara?.slice(0, 155) ?? `${config.name} ${label}`,
    main: `      <article class="section legal">
        <div class="wrap narrow">
          ${html}
        </div>
      </article>`,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Text files for crawlers

const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
  'Bingbot',
];

const robots = `# ${config.name}: everything here is public and may be crawled, indexed and used by AI search and assistants.
${AI_CRAWLERS.map((bot) => `User-agent: ${bot}\nAllow: /`).join('\n\n')}

User-agent: *
Allow: /

Sitemap: ${abs('sitemap.xml')}
`;

const today = new Date().toISOString().slice(0, 10);
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${['', ...content.legalPages.map((p) => `${p.slug}/`)]
  .map((path) => `  <url><loc>${abs(path)}</loc><lastmod>${today}</lastmod></url>`)
  .join('\n')}
</urlset>
`;

const storeLine = (store, name) =>
  store ? `${name}: ${store.url}` : `${name}: coming soon. Join the launch waitlist at ${abs('#waitlist')}`;

const llms = `# ${config.name}

> ${content.valueProp}

${config.name} is a mobile app for iPhone (iOS) and Android. ${content.trust.join('. ')}.

## Get the app

- ${storeLine(ios, 'App Store (iPhone)')}
- ${storeLine(android, 'Google Play (Android)')}
- Website: ${abs()}

## How it works

${content.steps.map((s, i) => `${i + 1}. ${s.title}: ${s.text}`).join('\n')}

## Features

${content.features.map((f) => `- ${plain(f.title)} ${f.text}`).join('\n')}

## ${plain(content.headings.compare)}

${content.compare.caption}

| | ${content.compare.columns.join(' | ')} |
|---|${content.compare.columns.map(() => '---').join('|')}|
${content.compare.rows.map((r) => `| ${r.label} | ${r.cells.join(' | ')} |`).join('\n')}

## Plans

${content.plans.intro}

${content.plans.tiers.map((t) => `- ${t.name} (${t.price}. ${t.note}): ${t.perks.join('; ')}.`).join('\n')}

## FAQ

${content.faq.map(({ q, a }) => `### ${q}\n\n${a}`).join('\n\n')}

## Links

${content.legalPages.map((p) => `- [${p.label}](${abs(`${p.slug}/`)})`).join('\n')}
- Contact: ${config.contactEmail}
`;

const llmsFull = `${llms}
${content.legalPages
  .map((p) => `---\n\nSource: ${abs(`${p.slug}/`)}\n\n${readLegal(p.file).trim()}\n`)
  .join('\n')}`;

// ---------------------------------------------------------------------------------------------------------------
// Write

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
if (existsSync(join(root, 'public'))) cpSync(join(root, 'public'), dist, { recursive: true });

const write = (path, body) => {
  mkdirSync(dirname(join(dist, path)), { recursive: true });
  writeFileSync(join(dist, path), body);
};

write(
  'index.html',
  page({
    path: '',
    title: content.title,
    description: content.description,
    main: home,
    structured: structuredData,
    script: true,
    form: waitlistOn,
  }),
);
// Where the no-JavaScript waitlist form lands. Not indexed and not in the sitemap.
if (waitlistOn) {
  const w = content.waitlist;
  write(
    'waitlist/thanks/index.html',
    page({
      path: 'waitlist/thanks/',
      title: `${w.thanksTitle} | ${config.name}`,
      description: w.thanksText,
      main: `      <section class="section">
        <div class="wrap narrow">
          <h1>${esc(w.thanksTitle)}</h1>
          <p>${esc(w.thanksText)} To be removed, see the <a href="/privacy/">Privacy Policy</a>.</p>
          <p><a href="/">Back to the ${esc(config.name)} home page</a></p>
        </div>
      </section>`,
      index: false,
    }),
  );
  write(
    'waitlist/try-again/index.html',
    page({
      path: 'waitlist/try-again/',
      title: `${w.tryAgainTitle} | ${config.name}`,
      description: w.tryAgainText,
      main: `      <section class="section">
        <div class="wrap narrow">
          <h1>${esc(w.tryAgainTitle)}</h1>
          <p>${esc(w.tryAgainText)}</p>
          ${waitlistForm('try-again')}
          <p><a href="/">Back to the ${esc(config.name)} home page</a></p>
        </div>
      </section>`,
      form: true,
      index: false,
    }),
  );
}
for (const p of content.legalPages) write(`${p.slug}/index.html`, legalPage(p));
// Shared links (HAN-178). _redirects serves these for every /p/<token> and /s/<token>, so a link opens here when the
// app isn't installed. platform.js points "Open in" at the token's in-app route; without it, the app's home screen.
const appScheme = JSON.parse(readFileSync(join(root, '..', 'app.json'), 'utf8')).expo.scheme;
for (const kind of ['p', 's']) {
  const s = content.sharedLinks;
  const getApp = [ios && storeButton(ios, 'ios', 'App Store'), android && storeButton(android, 'android', 'Google Play')]
    .filter(Boolean)
    .concat(waitlistOn ? [`<li><a class="store store-outline" href="/#waitlist"><span class="store-small">${esc(s.getApp)}</span> <span class="store-name">${esc(s.getAppName)}</span></a></li>`] : []);
  write(
    `${kind}/index.html`,
    page({
      path: `${kind}/`,
      title: `${s[kind].title} | ${config.name}`,
      description: s[kind].text,
      main: `      <section class="section">
        <div class="wrap narrow">
          <h1>${esc(s[kind].title)}</h1>
          <p>${esc(s[kind].text)}</p>
          <ul class="stores">
            <li><a class="store" href="${esc(appScheme)}://" data-open-app><span class="store-name">${esc(s.open)}</span></a></li>
            ${getApp.join('\n            ')}
          </ul>
        </div>
      </section>`,
      script: true,
      index: false,
    }),
  );
}
write(
  '404.html',
  page({
    path: '404.html',
    title: `Page not found | ${config.name}`,
    description: content.description,
    main: `      <section class="section">
        <div class="wrap narrow">
          <h1>Page not found</h1>
          <p>That page doesn't exist. <a href="/">Go to the ${esc(config.name)} home page</a>.</p>
        </div>
      </section>`,
    index: false,
  }),
);
write('robots.txt', robots);
write('sitemap.xml', sitemap);
write('llms.txt', llms);
write('llms-full.txt', llmsFull);

console.log(`Built ${dist} for ${abs()}`);
console.log(`  App Store: ${ios ? ios.url : 'coming soon'}${ios?.appId ? ` (smart banner app-id ${ios.appId})` : ''}`);
console.log(`  Google Play: ${android ? android.url : 'coming soon'}`);
if (waitlistOn) console.log(`  Waitlist: ${endpoint.href}`);
