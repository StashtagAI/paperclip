# StashtagAI landing page

The public site at `https://stashtag.ai/` (HAN-96). It has one job: send visitors to the iOS and Android apps. It is
static HTML and CSS, kept apart from the Expo app, and builds without installing anything.

```bash
cd landing
npm run check      # builds dist/ and checks it (needs Node 18+, no npm install)
npx serve dist     # or: python3 -m http.server -d dist 8787
```

All copy and links are in the raw HTML. There is no client framework. One inline script moves Google Play first for
Android visitors, submits the waitlist form inline and opens the phone menu; a one-line `<head>` script collapses that
menu before first paint. Without JavaScript the page works the same and the nav links simply stay on show.

## Where things live

| File | What |
| --- | --- |
| `site.config.json` | **The only place to edit** the canonical domain, contact email, store links and waitlist function URL. `contactEmail` also fills the `[PRIVACY EMAIL]` / `[CONTACT EMAIL]` placeholders in `../legal/*.md`, and `npm run check` fails if one is left |
| `src/content.mjs` | All copy: nav, hero, how it works, features, comparison table, plans, FAQ. The page, JSON-LD and `llms.txt` are generated from it, so a translation is one more copy of this file |
| `src/styles.css`, `src/platform.js` | Inlined into each page at build time, with CSP hashes computed by the build |
| `build.mjs` | Writes `dist/`: home page, `/privacy/`, `/terms/`, `/data-deletion/`, `/support/` (from `../legal/*.md`), `/p/` and `/s/` (shared links, see below), `404.html`, `robots.txt`, `sitemap.xml`, `llms.txt`, `llms-full.txt`, and while the waitlist is open `/waitlist/thanks/` and `/waitlist/try-again/` (noindex, not in the sitemap) |
| `check.mjs` | Fails the build if the page and the FAQ JSON-LD drift apart, a store link doesn't match the config, a page has more than one `h1`, `robots.txt` stops allowing an AI crawler, a colour pair (including the section tints) drops below WCAG AA contrast, a category name no longer matches the app's `KIND_LABELS`, a screenshot lacks alt text, a size or its files, the comparison table loses its caption or headers, or a price appears before Premium is on sale |
| `public/` | Copied as-is: icons, OG image, app screenshots (`assets/shots/`), `_headers` |
| `og/og.html` | Source for `public/assets/og.png` (1200×630) |
| `og/app-shots/` | Captures the app screenshots from the app's real web build, with sample data (see below) |
| `og/shots.mjs` | Turns those PNGs into `public/assets/shots/<name>-<light\|dark>-<300\|600>.<avif\|webp>` |

## When the store listings go live

Edit `site.config.json`, then rebuild and deploy:

```json
"appStore": { "url": "https://apps.apple.com/app/id<ID>", "appId": "<ID>" },
"googlePlay": { "url": "https://play.google.com/store/apps/details?id=ai.stashtag.app", "packageId": "ai.stashtag.app" }
```

- An empty `url` shows the launch waitlist form for that platform (see below). A filled-in `url` shows a download
  link instead and adds it to the JSON-LD (`downloadUrl`, `sameAs`) and `llms.txt`. With one listing live, the form
  stays for the other platform only; with both live, the form, its pages, the FAQ entry and the CSP allowance go away.
- `appStore.appId` turns on Safari's Smart App Banner (`<meta name="apple-itunes-app">`). Leave it empty until the
  app is live.
- The buttons are text, not Apple's or Google's badge artwork. Both companies only allow their badges once the app is
  listed. At launch, download the official badges (Apple Marketing Tools and Google Play's badge generator) into
  `public/assets/` and swap them into `storeButton()` in `build.mjs`. Keep the store name as the image's `alt`.

## Launch waitlist (HAN-100)

Until a store listing is live, its button is an email form: email, an optional iPhone/Android choice, and a hidden
honeypot field. It is a plain `<form method="post">` to the `waitlist` Supabase Edge Function, which answers with a 303
to `/waitlist/thanks/` (or `/waitlist/try-again/` for a bad email or too many tries), so it works with no JavaScript.
`src/platform.js` enhances it: it preselects the platform from the user agent, passes `utm_*` from the page URL, and
submits with `fetch` (`Accept: application/json`), announcing the result in the form's `role="status"` message.

**The function is the only write path.** It validates and lowercases the email, drops honeypot submissions (replying
"ok"), and calls `public.waitlist_signup()` with the service role, which allows 5 tries per IP in 10 minutes and 20 per
day (it stores only an HMAC of the IP, for 24 hours) and ignores an address that is already on the list. A repeat
signup gets the same "you're on the list" reply, so the form never reveals who signed up. `waitlist_signups` and
`waitlist_attempts` have RLS on and no grants at all for `anon` or `authenticated`. The site never holds a Supabase key.

Config: `site.config.json` → `waitlist.endpoint` is the function URL,
`https://<project-ref>.supabase.co/functions/v1/waitlist`. The build puts its origin in each page's CSP
(`form-action`, and `connect-src` on the home page) and fails if it is empty while a listing is missing. For a
local test build, `WAITLIST_ENDPOINT=http://127.0.0.1:54321/functions/v1/waitlist node build.mjs` overrides it.

Deploy the backend (from the repo root, after the PR merges, following the migration rules in the root README):

```bash
supabase db push                                        # adds waitlist_signups, waitlist_attempts, waitlist_signup()
supabase secrets set WAITLIST_IP_SALT="$(openssl rand -hex 32)"   # required: the function refuses signups without it
supabase functions deploy waitlist --no-verify-jwt      # a plain HTML form can't send a JWT
# Only if the site is not at https://stashtag.ai/ (redirect target; its origin is always allowed):
supabase secrets set WAITLIST_SITE_URL=https://stashtag.ai/
# Only to change which other pages may post (exact origins, comma-separated; replaces the default list):
supabase secrets set WAITLIST_ALLOWED_ORIGINS=https://stashtag.ai,https://www.stashtag.ai
```

Allowed `Origin`s (HAN-106): `WAITLIST_SITE_URL`'s, `https://stashtag.ai` and `https://www.stashtag.ai` (or
`WAITLIST_ALLOWED_ORIGINS`), and this project's Cloudflare Pages previews, `https://<8-hex hash>.stashtag-landing.pages.dev`
(not branch aliases, and never any other `*.pages.dev`). Everything else gets 403, including `Origin: null`; a request
with no `Origin` at all (curl) is let through and still rate-limited. The per-IP limit uses only the client-IP header
the Supabase gateway sets (`CLIENT_IP_HEADER` in `handler.ts`), and a request without it is refused, not pooled. Over
300 tries an hour from all IPs, `waitlist_signup()` answers `busy` and the function logs
`waitlist: global hourly cap reached`.

**Export the list** (service role or the dashboard SQL editor; never from the site):

```bash
# CSV with the Supabase CLI's linked database, or paste the SELECT into Dashboard › SQL Editor and download the CSV.
psql "$SUPABASE_DB_URL" -c "\copy (select email, platform, source, utm, created_at from public.waitlist_signups order by created_at) to 'waitlist.csv' csv header"
```

`SUPABASE_DB_URL` is the connection string from Dashboard › Project Settings › Database. To remove someone who asks
(Privacy Policy, section 7): `delete from public.waitlist_signups where email = 'name@example.com';` (the column is
`citext`, so case doesn't matter). After the launch email goes out, delete the list within 90 days, as the Privacy
Policy says.

Tests: `node --experimental-strip-types supabase/functions/waitlist/test.ts` (handler) and
`supabase/tests/database/waitlist.test.sql` (grants, dedupe, rate limit; runs in CI's `db` job).

## Shared links (HAN-178)

The app shares posts as `https://stashtag.ai/p/<token>` and lists as `https://stashtag.ai/s/<token>`. Where the app
is installed, iOS (universal links) and Android (App Links) open it instead of the browser. They trust it because of
two files in `public/.well-known/`:

- `apple-app-site-association`: Team ID `625CDW6WGG` + bundle ID `ai.stashtag.app`, paths `/p/*` and `/s/*`.
  `_headers` serves it as `application/json`.
- `assetlinks.json`: package `ai.stashtag.app` and the SHA-256 of the Android signing cert. Once the app is on Google
  Play, add the Play App Signing key (Play Console › App integrity) to `sha256_cert_fingerprints` too.

Everyone else gets `/p/` or `/s/` (`_redirects` serves them for any token, with a 200 and no redirect). The page shows
nothing from the post or list, only "Open in StashtagAI" (`stashtag://p/<token>`, set by `platform.js`) and "Get
StashtagAI" (the store links, or the waitlist while a listing is missing). Both pages are `noindex`.

The host must serve both files over https with **no redirect**, so the files and pages rely on Cloudflare Pages
(`_headers`, `_redirects`). On Vercel, `trailingSlash` would redirect the extensionless AASA file. After a deploy:

```bash
curl -sI https://stashtag.ai/.well-known/apple-app-site-association   # 200, content-type: application/json
curl -s https://stashtag.ai/.well-known/assetlinks.json
curl -sI https://stashtag.ai/p/0123456789abcdef0123456789abcdef        # 200, x-robots-tag: noindex
```

The app's `app.json` and `src/lib/share.ts` must name the same host; `src/lib/__tests__/app-links.test.ts` checks.

## Domain

To change the domain, edit `siteUrl`. The canonical URL, Open Graph URLs, JSON-LD IDs, sitemap and robots `Sitemap:`
line all follow from it.

## Deploy

The output is just `dist/`. Every host serves it unchanged. Each page is `<slug>/index.html`, so URLs end in `/`.

**Cloudflare Pages:** create a project from this repo with root directory `landing`, build command `node build.mjs` and
output directory `dist`. To deploy from a laptop:

```bash
cd landing && node build.mjs && npx wrangler pages deploy dist --project-name stashtag-landing
```

Cloudflare applies `dist/_headers` (security headers, and a 1-week cache on `/assets/`) and serves `404.html` for
unknown paths.

**Vercel:** create a new project from this repo with root directory `landing`. `vercel.json` sets the build, output,
headers and trailing slashes. Keep it separate from the app.stashtag.ai project. From a laptop:

```bash
cd landing && npx vercel@latest deploy --prod
```

**S3 + CloudFront:** use the bucket's *static website hosting* endpoint as the CloudFront origin (it resolves
`/privacy/` to `/privacy/index.html`), with `404.html` as the error document. Upload with:

```bash
cd landing && node build.mjs
aws s3 sync dist s3://<bucket> --delete --exclude _headers --exclude "assets/*" --cache-control "public, max-age=0, must-revalidate"
aws s3 sync dist/assets s3://<bucket>/assets --delete --cache-control "public, max-age=604800, stale-while-revalidate=86400"
aws cloudfront create-invalidation --distribution-id <id> --paths "/*"
```

Add the `_headers` security headers as a CloudFront response headers policy.

The Content-Security-Policy is a `<meta>` tag in each page, so it works on every host. `_headers` and `vercel.json`
only add headers that are safe anywhere. `_headers` is also published as a plain file on Vercel and S3, which is
harmless.

## SEO and AI crawlers

- `robots.txt` allows everything and names GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-SearchBot,
  Claude-User, PerplexityBot, Google-Extended, Applebot-Extended, CCBot and Bingbot explicitly.
- `llms.txt` is a plain-language summary (product, how it works, features, FAQ, store links). `llms-full.txt` adds the
  legal pages. The home page links to `llms.txt` with `<link rel="alternate">`.
- JSON-LD: `Organization`, `WebSite`, `MobileApplication` (iOS and Android, `LifestyleApplication`, price 0) and an
  `FAQPage` that matches the visible FAQ exactly.
- To re-render the OG image after a copy change:
  `npx playwright screenshot --viewport-size=1200,630 "file://$PWD/og/og.html" public/assets/og.png`
- When the app renames a category, update `categories` in `src/content.mjs`, add the old name to
  `retiredCategories`, and re-capture the screenshots (below) and their `alt` text.

## App screenshots (HAN-196)

The hero and feature images are real screens from the app's own web build, filled with invented sample data, at
390×844 (2×), light and dark. `og/app-shots/capture.cjs` serves the export and answers its Supabase calls from
`og/app-shots/fixtures.cjs`, so nothing touches a real database or account. To re-capture after a UI change:

```bash
# from the repo root: export the app against the fake backend the script intercepts
EXPO_PUBLIC_SUPABASE_URL=https://mock.supabase.co EXPO_PUBLIC_SUPABASE_ANON_KEY=mock-anon-key \
  npx expo export --platform web --output-dir /tmp/stashtag-web
# with Playwright and sharp installed anywhere (they are not site dependencies):
PLAYWRIGHT=/path/to/node_modules/playwright node landing/og/app-shots/capture.cjs /tmp/stashtag-web /tmp/stashtag-shots
SHARP=/path/to/node_modules/sharp node landing/og/shots.mjs /tmp/stashtag-shots
```

Then check each image against its `alt` in `src/content.mjs` (`hero` and `features`), and re-render the OG image.
