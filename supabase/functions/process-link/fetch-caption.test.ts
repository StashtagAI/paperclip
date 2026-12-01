// Run: node --experimental-strip-types fetch-caption.test.ts  (fetch is mocked; no network)
import assert from "node:assert/strict";
import { ACTORS, apifyToken, fetchCaption, fetchDisabled } from "./fetch-caption.ts";

type Call = { url: string; init?: RequestInit };
function mock(routes: [RegExp, (c: Call) => Response | Promise<Response>][]) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const c = { url: String(input), init };
    calls.push(c);
    const r = routes.find(([re]) => re.test(c.url));
    if (!r) throw new Error(`unexpected fetch ${c.url}`);
    return r[1](c);
  }) as typeof fetch;
  return { fn, calls };
}
const j = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const env = (o: Record<string, string>) => (k: string) => o[k];
const IG = new URL("https://www.instagram.com/reel/ABC123/?igsh=xyz");
const TT = new URL("https://www.tiktok.com/@chef/video/7135066022469782790?is_from_webapp=1");

// kill switches
assert.equal(fetchDisabled("instagram", env({})), null);
assert.equal(fetchDisabled("instagram", env({ LINK_FETCH_ENABLED: "false" })), "disabled");
assert.equal(fetchDisabled("tiktok", env({ LINK_FETCH_TIKTOK: "0" })), "disabled");
assert.equal(fetchDisabled("instagram", env({ LINK_FETCH_TIKTOK: "0" })), null);
{
  const m = mock([]);
  const r = await fetchCaption(IG, env({ LINK_FETCH_ENABLED: "off", APIFY_TOKEN: "t" }), m.fn);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.reason, "disabled");
  assert.equal(m.calls.length, 0);
}

// Instagram without a token: no network, needs capture
{
  const m = mock([]);
  const r = await fetchCaption(IG, env({}), m.fn);
  assert.deepEqual([r.ok, !r.ok && r.reason, m.calls.length], [false, "no_token", 0]);
}

// token secret names: APIFY_TOKEN wins, then the board's Scrapely_API_Key
{
  assert.equal(apifyToken(env({})), undefined);
  assert.equal(apifyToken(env({ Scrapely_API_Key: " k " })), "k");
  assert.equal(apifyToken(env({ SCRAPELY_API_KEY: "k" })), "k");
  assert.equal(apifyToken(env({ APIFY_TOKEN: "a", Scrapely_API_Key: "k" })), "a");
  assert.equal(apifyToken(env({ APIFY_TOKEN: " ", Scrapely_API_Key: "k" })), "k");
  const m = mock([[/api\.apify\.com/, () => j([{ caption: "Tacos" }])]]);
  const r = await fetchCaption(IG, env({ Scrapely_API_Key: "k" }), m.fn);
  assert.equal(r.ok && r.caption, "Tacos");
  assert.equal((m.calls[0].init?.headers as Record<string, string>).authorization, "Bearer k");
}

// Instagram via Apify: caption returned, share params stripped, token in header (not the URL), billing capped
{
  const m = mock([[/api\.apify\.com/, () => j([{ caption: "  Best tacos in Denver: Tacos Tequila Whiskey  ", shortCode: "ABC123" }])]]);
  const r = await fetchCaption(IG, env({ APIFY_TOKEN: "secret" }), m.fn);
  assert.ok(r.ok);
  assert.equal(r.ok && r.caption, "Best tacos in Denver: Tacos Tequila Whiskey");
  assert.equal(r.ok && r.via, "apify_instagram");
  assert.equal(r.cost_usd, ACTORS.instagram.usdPerResult);
  const c = m.calls[0];
  assert.match(c.url, /\/acts\/apify~instagram-scraper\/run-sync-get-dataset-items\?/);
  assert.match(c.url, /maxItems=1/);
  assert.doesNotMatch(c.url, /secret/);
  assert.equal((c.init?.headers as Record<string, string>).authorization, "Bearer secret");
  assert.deepEqual(JSON.parse(String(c.init?.body)).directUrls, ["https://www.instagram.com/reel/ABC123/"]);
  assert.equal(IG.search, "?igsh=xyz"); // caller's URL untouched
}

// Instagram private / login wall / empty caption / actor error / no items
for (const [reply, reason] of [
  [j([{ error: "restricted_page", errorDescription: "Private" }]), "not_available"],
  [j([]), "not_available"],
  [j([{ caption: "   " }]), "empty_caption"],
  [j({ error: { type: "actor-is-not-rented" } }, 403), "apify_403"],
  [j({ error: { type: "run-failed", message: "Actor run did not succeed (run ID: x, status: TIMED-OUT)." } }, 400), "timeout"],
  [j({ error: { type: "invalid-input", message: "Input is not valid" } }, 400), "apify_400"],
] as const) {
  const m = mock([[/api\.apify\.com/, () => reply.clone()]]);
  const r = await fetchCaption(IG, env({ APIFY_TOKEN: "t" }), m.fn);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.reason, reason);
}

// timeout: abort is reported as "timeout", not thrown
{
  const hang = (c: { init?: RequestInit }) =>
    new Promise<Response>((_, reject) => c.init?.signal?.addEventListener("abort", () => reject(c.init!.signal!.reason)));
  const m = mock([[/api\.apify\.com/, hang]]);
  const alive = setTimeout(() => {}, 5000); // Node unrefs AbortSignal.timeout's timer; keep the loop up
  const r = await fetchCaption(IG, env({ APIFY_TOKEN: "t" }), m.fn, 50);
  clearTimeout(alive);
  assert.equal(!r.ok && r.reason, "timeout");
}

// TikTok: oEmbed title wins, Apify not called
{
  const m = mock([[/tiktok\.com\/oembed/, () => j({ title: "3 cafés in Lisbon: Fábrica, Copenhagen Coffee Lab, Hello Kristof" })]]);
  const r = await fetchCaption(TT, env({ APIFY_TOKEN: "t" }), m.fn);
  assert.ok(r.ok && r.via === "tiktok_oembed");
  assert.equal(r.cost_usd, 0);
  assert.equal(m.calls.length, 1);
  assert.match(m.calls[0].url, /oembed\?url=https%3A%2F%2Fwww\.tiktok\.com%2F%40chef%2Fvideo%2F7135066022469782790$/);
}

// TikTok: oEmbed without title -> Apify `text`; no token -> empty_caption (no Apify call)
{
  const m = mock([[/tiktok\.com\/oembed/, () => j({ type: "video" })], [/api\.apify\.com/, () => j([{ text: "Shakshuka: 4 eggs, 1 can tomatoes" }])]]);
  const r = await fetchCaption(TT, env({ APIFY_TOKEN: "t" }), m.fn);
  assert.ok(r.ok && r.via === "apify_tiktok" && r.caption.startsWith("Shakshuka"));
  assert.match(m.calls[1].url, /clockworks~tiktok-scraper/);
  // clockworks rejects (400) any spend cap under its $0.50 minimum
  assert.ok(Number(new URL(m.calls[1].url).searchParams.get("maxTotalChargeUsd")) >= 0.5);
  assert.equal(new URL(m.calls[0].url).searchParams.get("maxTotalChargeUsd"), null);
  assert.equal(JSON.parse(String(m.calls[1].init?.body)).shouldDownloadVideos, false);

  const m2 = mock([[/tiktok\.com\/oembed/, () => j({}, 400)]]);
  const r2 = await fetchCaption(TT, env({}), m2.fn);
  assert.equal(!r2.ok && r2.reason, "empty_caption");
  assert.equal(m2.calls.length, 1);
}

// vm.tiktok.com short link: follow redirects on allowlisted hosts only
{
  const m = mock([
    [/vm\.tiktok\.com/, () => new Response(null, { status: 301, headers: { location: "https://www.tiktok.com/@chef/video/1?_t=x" } })],
    [/tiktok\.com\/oembed/, () => j({ title: "caption" })],
  ]);
  const r = await fetchCaption(new URL("https://vm.tiktok.com/ZMabc/"), env({}), m.fn);
  assert.ok(r.ok);
  assert.match(m.calls[1].url, /url=https%3A%2F%2Fwww\.tiktok\.com%2F%40chef%2Fvideo%2F1$/);

  const evil = mock([
    [/vm\.tiktok\.com/, () => new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest" } })],
    [/tiktok\.com\/oembed/, () => j({})],
  ]);
  await fetchCaption(new URL("https://vm.tiktok.com/ZMabc/"), env({}), evil.fn);
  assert.ok(evil.calls.every((c) => !c.url.includes("169.254")));
}

// tiktok.com/t/x share-sheet short link (HAN-18: sent to Apify unresolved and got apify_400)
{
  const full = "https://www.tiktok.com/@crowdedkitchen/video/7684280650819521806?_r=1&_t=ZP-9BIRtkI5Sc2";
  const m = mock([
    [/www\.tiktok\.com\/t\//, () => new Response(null, { status: 301, headers: { location: full } })],
    [/tiktok\.com\/oembed/, () => j({ type: "video" })],
    [/api\.apify\.com/, () => j([{ text: "Meatball sub bites" }])],
  ]);
  const r = await fetchCaption(new URL("https://www.tiktok.com/t/ZPLsKo72W/"), env({ APIFY_TOKEN: "t" }), m.fn);
  assert.ok(r.ok && r.via === "apify_tiktok");
  assert.equal(r.cost_usd, ACTORS.tiktok.usdPerResult);
  assert.deepEqual(JSON.parse(String(m.calls[2].init?.body)).postURLs, ["https://www.tiktok.com/@crowdedkitchen/video/7684280650819521806"]);

  // a full video URL is never fetched as a short link
  const m2 = mock([[/tiktok\.com\/oembed/, () => j({ title: "caption" })]]);
  await fetchCaption(TT, env({}), m2.fn);
  assert.equal(m2.calls.length, 1);
}

// Pinterest (HAN-165): pin page, then the page it links to. Pin HTML is the real <head> of a public pin (2026-12-01).
{
  const PUB = async () => ["93.184.216.34"];
  const meta = (n: string, c: string) => `<meta content="${c}" data-app="true" name="${n}" property="${n}"/>`;
  const pinHtml = (o: { title?: string; desc?: string; src?: string }) =>
    `<html><head>${o.title ? meta("og:title", o.title) : ""}${o.desc ? meta("og:description", o.desc) : ""}${o.src ? meta("og:see_also", o.src) + meta("pinterestapp:source", o.src) : ""}</head><body>${"x".repeat(2000)}</body></html>`;
  const html = (b: string) => new Response(b, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  const PIN = new URL("https://www.pinterest.com/pin/553450241712347294/");
  const recipe = { "@context": "https://schema.org", "@type": "Recipe", name: "A Simple Focaccia", recipeIngredient: ["500 g flour"], recipeInstructions: [{ "@type": "HowToStep", text: "Mix." }] };
  const pin = pinHtml({
    title: "A Simple Sourdough Focaccia | The Perfect Loaf | Recipe | Small batch sourdough focaccia, Sourdough focaccia with roasted garlic",
    desc: "My recipe for a simple sourdough focaccia with a golden, crisp crust. Easy &amp; delicious! | Simple focaccia, Foccacia recipe",
    src: "https://www.theperfectloaf.com/a-simple-focaccia/",
  });

  // recipe pin: description (keywords cut) + source page JSON-LD, no Apify, no cost
  {
    const m = mock([
      [/pinterest\.com\/pin\//, () => html(pin)],
      [/theperfectloaf\.com/, () => html(`<script type="application/ld+json">${JSON.stringify(recipe)}</script><p>blog text</p>`)],
    ]);
    const r = await fetchCaption(PIN, env({ APIFY_TOKEN: "t" }), m.fn, undefined, PUB);
    assert.ok(r.ok && r.via === "pinterest_page");
    assert.equal(r.caption, "A Simple Sourdough Focaccia\nMy recipe for a simple sourdough focaccia with a golden, crisp crust. Easy & delicious!");
    assert.equal(r.cost_usd, 0);
    assert.equal(r.source?.linked[0].type, "Recipe");
    assert.equal(r.source?.text, ""); // structured data wins; no page text
    assert.ok(m.calls.every((c) => !c.url.includes("apify")));
  }

  // no structured data: readable text, scripts/nav left out
  {
    const m = mock([
      [/pinterest\.com\/pin\//, () => html(pinHtml({ title: "Lisbon restaurants", src: "https://guide.example.com/lisbon" }))],
      [/guide\.example\.com/, () => html("<nav><li>Home</li></nav><script>var a=1</script><h1>Where to eat</h1><p>Time Out Market &amp; Alma.</p><footer><p>Copyright</p></footer>")],
    ]);
    const r = await fetchCaption(PIN, env({}), m.fn, undefined, PUB);
    assert.ok(r.ok);
    assert.equal(r.source?.text, "Where to eat\nTime Out Market & Alma.");
  }

  // source page that is not public / not html / fails: the pin description still goes through
  for (const bad of [
    { src: "http://insecure.example.com/x" },
    { src: "https://192.168.1.1/x" },
    { src: "https://www.instagram.com/p/ABC/" },
    { src: "https://www.pinterest.com/pin/1/" },
    { src: "https://down.example.com/x", fail: true },
  ]) {
    const m = mock([
      [/pinterest\.com\/pin\/5/, () => html(pinHtml({ title: "Cafe pin", desc: "Best flat white in town", src: bad.src }))],
      [/down\.example\.com/, () => { throw new Error("boom"); }],
    ]);
    const r = await fetchCaption(PIN, env({}), m.fn, undefined, PUB);
    assert.ok(r.ok && !r.source, bad.src);
    assert.equal(m.calls.length, bad.fail ? 2 : 1, bad.src);
  }

  // a source host that resolves to a private address is never fetched
  {
    const m = mock([[/pinterest\.com\/pin\/5/, () => html(pinHtml({ title: "t", src: "https://rebind.example.com/x" }))]]);
    const r = await fetchCaption(PIN, env({}), m.fn, undefined, async () => ["10.0.0.5"]);
    assert.ok(r.ok && !r.source);
    assert.equal(m.calls.length, 1);
  }

  // a source redirect that points inward is not followed
  {
    const m = mock([
      [/pinterest\.com\/pin\/5/, () => html(pinHtml({ title: "t", src: "https://go.example.com/x" }))],
      [/go\.example\.com/, () => new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest" } })],
    ]);
    await fetchCaption(PIN, env({}), m.fn, undefined, PUB);
    assert.ok(m.calls.every((c) => !c.url.includes("169.254")));
  }

  // pin with nothing readable (login wall: generic title, no description, no link) -> capture screen
  {
    const m = mock([[/pinterest\.com\/pin\/5/, () => html(pinHtml({ title: "Pinterest" }))]]);
    const r = await fetchCaption(PIN, env({ APIFY_TOKEN: "t" }), m.fn, undefined, PUB);
    assert.deepEqual([r.ok, !r.ok && r.reason], [false, "empty_caption"]);
    const gone = mock([[/pinterest\.com\/pin\/5/, () => new Response("nope", { status: 404 })]]);
    const r2 = await fetchCaption(PIN, env({}), gone.fn, undefined, PUB);
    assert.deepEqual([r2.ok, !r2.ok && r2.reason], [false, "empty_caption"]);
  }

  // kill switches
  assert.equal(fetchDisabled("pinterest", env({})), null);
  assert.equal(fetchDisabled("pinterest", env({ LINK_FETCH_PINTEREST: "false" })), "disabled");
  assert.equal(fetchDisabled("pinterest", env({ LINK_FETCH_ENABLED: "off" })), "disabled");
  assert.equal(fetchDisabled("instagram", env({ LINK_FETCH_PINTEREST: "false" })), null);
  {
    const m = mock([]);
    const r = await fetchCaption(PIN, env({ LINK_FETCH_PINTEREST: "0" }), m.fn, undefined, PUB);
    assert.deepEqual([r.ok, !r.ok && r.reason, m.calls.length], [false, "disabled", 0]);
  }

  // pin.it: pin.it -> api.pinterest.com/url_shortener -> pin page; any other landing is refused
  {
    const m = mock([
      [/pin\.it\//, () => new Response(null, { status: 308, headers: { location: "https://api.pinterest.com/url_shortener/4lGsZHB/redirect/" } })],
      [/api\.pinterest\.com\/url_shortener/, () => new Response(null, { status: 302, headers: { location: "https://www.pinterest.com/pin/553450241712347294/sent/?invite_code=x&sfo=1" } })],
      [/www\.pinterest\.com\/pin\/553450241712347294\/$/, () => html(pinHtml({ title: "Short link pin", desc: "From the share sheet" }))],
    ]);
    const r = await fetchCaption(new URL("https://pin.it/4lGsZHB"), env({}), m.fn, undefined, PUB);
    assert.ok(r.ok && r.caption === "Short link pin\nFrom the share sheet");
    const home = mock([
      [/pin\.it\//, () => new Response(null, { status: 308, headers: { location: "https://api.pinterest.com/url_shortener/abc/redirect/" } })],
      [/api\.pinterest\.com/, () => new Response(null, { status: 302, headers: { location: "https://www.pinterest.com" } })],
    ]);
    const r2 = await fetchCaption(new URL("https://pin.it/abc"), env({}), home.fn, undefined, PUB);
    assert.deepEqual([r2.ok, !r2.ok && r2.reason], [false, "not_a_post"]);
    const evil = mock([[/pin\.it\//, () => new Response(null, { status: 302, headers: { location: "https://evil.example.com/pin/1/" } })]]);
    const r3 = await fetchCaption(new URL("https://pin.it/zzz"), env({}), evil.fn, undefined, PUB);
    assert.equal(!r3.ok && r3.reason, "not_a_post");
    assert.equal(evil.calls.length, 1);
  }
}

console.log("fetch-caption tests passed");
