// Link-first capture (HAN-18): read the post's caption server-side so a shared link can build a card with no extra
// taps. TikTok: public oEmbed first (free), then Apify. Instagram: Apify only. Pinterest (HAN-165): the public pin
// page, then the page it links to; no Apify. Any failure returns ok:false and the app falls back to the capture
// screen; it never fails the link.
import { platformForHost } from "../_shared/link-filter.ts";
import { parseAllowedUrl, type Platform, platformOf } from "./url.ts";
import { decodeEntities, type LinkedData, readSourcePage, type ResolveFn } from "./linked.ts";
import { imageRefsFrom } from "./images.ts";
import { type VideoRef, videoRefFrom } from "./video.ts";

export type FetchVia = "tiktok_oembed" | "apify_instagram" | "apify_tiktok" | "pinterest_page";

/** What a pin links out to (HAN-165): the page's schema.org data and/or readable text, read once. */
export interface PinSource { url: string; text: string; linked: LinkedData[]; ms: number }

export type FetchOutcome =
  | { ok: true; caption: string; via: FetchVia; ms: number; cost_usd: number; video?: VideoRef; images?: string[]; source?: PinSource }
  | { ok: false; reason: string; ms: number; cost_usd: number; tried: FetchVia[]; video?: VideoRef; images?: string[]; source?: PinSource };

type Env = (k: string) => string | undefined;

const APIFY = "https://api.apify.com/v2/acts";
// Actors and prices checked against the Apify API on 2026-11-10 (pay per event; the free plan's per-result price).
// `maxChargeUsd` is the run's spend cap. It must be at least the actor's `minimalMaxTotalChargeUsd` or Apify answers
// 400 (clockworks' minimum is $0.50). maxItems=1 still means one result, so a run costs one result's price.
export const ACTORS = {
  instagram: { id: "apify~instagram-scraper", usdPerResult: 2.7 / 1000, maxChargeUsd: 0.05 },
  tiktok: { id: "clockworks~tiktok-scraper", usdPerResult: 3.7 / 1000, maxChargeUsd: 0.5 },
} as const;
type Actor = (typeof ACTORS)[keyof typeof ACTORS];
// Instagram runs usually take 9-22 s but some run past 27 s (HAN-43: two reels in a row on 2026-11-17), so allow 60 s.
// process-link still has ~90 s of the edge function's 150 s for extraction.
export const TIMEOUT_MS = 60_000;
const MAX_CAPTION = 20_000;

const off = (v: string | undefined) => v != null && /^(0|false|off|no)$/i.test(v.trim());

/**
 * Kill switches (Supabase secrets): LINK_FETCH_ENABLED turns all fetching off; LINK_FETCH_INSTAGRAM / LINK_FETCH_TIKTOK /
 * LINK_FETCH_PINTEREST turn one platform off (Pinterest's switch also stops the source-page read). Unset means on. Instagram also needs the Apify token (see apifyToken).
 */
export function fetchDisabled(platform: Platform, env: Env): string | null {
  if (off(env("LINK_FETCH_ENABLED"))) return "disabled";
  if (off(env(`LINK_FETCH_${platform.toUpperCase()}`))) return "disabled";
  return null;
}

/** The Apify API token. The board set it as `Scrapely_API_Key`; `APIFY_TOKEN` is the documented name. */
export const TOKEN_SECRETS = ["APIFY_TOKEN", "Scrapely_API_Key", "SCRAPELY_API_KEY"] as const;
export function apifyToken(env: Env): string | undefined {
  for (const k of TOKEN_SECRETS) {
    const v = env(k)?.trim();
    if (v) return v;
  }
  return undefined;
}

const clean = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, MAX_CAPTION) : "");

/**
 * Short links that redirect to the full post URL: vm.tiktok.com/x, tiktok.com/t/x from the share sheet, and pin.it/x,
 * which goes through api.pinterest.com/url_shortener/x/redirect/ (HAN-165).
 */
const isShortLink = (u: URL) => {
  const h = u.hostname.toLowerCase();
  return h === "vm.tiktok.com" || h === "pin.it" || (h === "api.pinterest.com" && u.pathname.startsWith("/url_shortener/")) || /^\/t\/[^/]+\/?$/.test(u.pathname);
};

/** Resolves a TikTok short link to the full video URL; oEmbed and Apify both want the full one. */
export async function resolveShortLink(u: URL, fetchFn: typeof fetch, signal: AbortSignal): Promise<URL> {
  let cur = new URL(u);
  for (let i = 0; i < 3 && isShortLink(cur); i++) {
    const r = await fetchFn(cur.toString(), { method: "GET", redirect: "manual", signal });
    await r.body?.cancel();
    const loc = r.headers.get("location");
    if (!loc) break;
    const next = new URL(loc, cur);
    // Stay on the allowlisted hosts: never follow a redirect anywhere else.
    if (next.protocol !== "https:" || next.port || next.username || (!platformForHost(next.hostname.toLowerCase()) && !isShortLink(next))) break;
    cur = next;
  }
  cur.search = "";
  return cur;
}

async function tiktokOembed(u: URL, fetchFn: typeof fetch, signal: AbortSignal): Promise<string> {
  const r = await fetchFn(`https://www.tiktok.com/oembed?url=${encodeURIComponent(u.toString())}`, { signal });
  if (!r.ok) return "";
  // `title` is the caption. As of Nov 2026 TikTok often omits it, so Apify is the fallback.
  return clean(((await r.json().catch(() => ({}))) as { title?: unknown }).title);
}

const PIN_UA = "Mozilla/5.0 (compatible; StashtagBot/1.0)";
const MAX_PIN_PAGE = 3_000_000;

/**
 * The pin page's og: tags. Pinterest renders them near the END of a ~1.4 MB page (about 1.3 MB in, after the scripts),
 * so the page is read until the last tag we use (pinterestapp:source) has passed, capped at MAX_PIN_PAGE bytes.
 */
async function readPin(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const dec = new TextDecoder();
  const chunks: string[] = [];
  let n = 0, tail = "", last = false;
  while (n < MAX_PIN_PAGE) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    const t = dec.decode(value, { stream: true });
    chunks.push(t);
    if (last) break; // one more chunk, so a tag whose content comes after its name is complete
    last = (tail + t).includes("pinterestapp:source");
    tail = t.slice(-40);
  }
  await reader.cancel().catch(() => {});
  return chunks.join("");
}

function metaTags(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attr = (n: string) => m[0].match(new RegExp(`\\s${n}=(?:"([^"]*)"|'([^']*)')`, "i"));
    const key = attr("property") ?? attr("name");
    const val = attr("content");
    const k = key?.[1] ?? key?.[2];
    if (k && !(k in out)) out[k] = decodeEntities(val?.[1] ?? val?.[2] ?? "").trim();
  }
  return out;
}

/**
 * Pin title and description from the public page. Pinterest appends search keywords after " | " to both ("A Simple
 * Focaccia | The Perfect Loaf | Recipe | Small batch focaccia, …"); they are not on the pin, so they are cut: a keyword
 * must never become an item.
 */
export function parsePin(html: string): { title: string; description: string; sourceUrl?: string } {
  const m = metaTags(html);
  const title = clean((m["og:title"] ?? "").split(" | ")[0]);
  const d = m["og:description"] ?? "";
  const cut = d.lastIndexOf(" | ");
  const description = clean(cut > 0 ? d.slice(0, cut) : d);
  return { title: title === "Pinterest" ? "" : title, description, sourceUrl: m["og:see_also"] || m["pinterestapp:source"] || undefined };
}

async function pinPage(u: URL, fetchFn: typeof fetch, signal: AbortSignal): Promise<string> {
  let cur = u;
  for (let i = 0; i < 3; i++) {
    const r = await fetchFn(cur.toString(), { redirect: "manual", headers: { "user-agent": PIN_UA, accept: "text/html" }, signal });
    if (r.status >= 300 && r.status < 400) {
      await r.body?.cancel();
      const loc = r.headers.get("location");
      const next = loc ? parseAllowedUrl(new URL(loc, cur).toString()) : null;
      if (!next || platformOf(next) !== "pinterest") return "";
      cur = next;
      continue;
    }
    if (!r.ok) { await r.body?.cancel(); return ""; }
    return await readPin(r);
  }
  return "";
}

/** One synchronous actor run; returns the dataset items. Billing is capped at one result and a few cents. */
async function apifyRun(actor: Actor, input: unknown, token: string, fetchFn: typeof fetch, signal: AbortSignal) {
  // Ask Apify to stop the run (and the billing) a little before our own abort.
  const q = new URLSearchParams({
    timeout: String(Math.floor(TIMEOUT_MS / 1000) - 3),
    maxItems: "1",
    maxTotalChargeUsd: String(actor.maxChargeUsd),
  });
  const r = await fetchFn(`${APIFY}/${actor.id}/run-sync-get-dataset-items?${q}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
    signal,
  });
  if (!r.ok) {
    // A run that hits our `timeout` comes back as 400 run-failed "... status: TIMED-OUT"; report it as a timeout.
    const body = await r.text().catch(() => "");
    if (/TIMED-OUT/.test(body)) throw new DOMException("Apify run timed out", "TimeoutError");
    throw new Error(`apify_${r.status}`);
  }
  const items = await r.json();
  return Array.isArray(items) ? (items as Record<string, unknown>[]) : [];
}

/**
 * Fetches the caption for an allowlisted Instagram/TikTok link. `cost_usd` is an estimate from the actor's list price
 * (results returned x price per result), not Apify's invoice.
 */
export async function fetchCaption(url: URL, env: Env, fetchFn: typeof fetch = fetch, timeoutMs = TIMEOUT_MS, resolve?: ResolveFn): Promise<FetchOutcome> {
  const t0 = Date.now();
  const platform = platformOf(url);
  const tried: FetchVia[] = [];
  let cost = 0;
  const fail = (reason: string, video?: VideoRef): FetchOutcome => ({ ok: false, reason, ms: Date.now() - t0, cost_usd: cost, tried, ...(video ? { video } : {}) });
  const okay = (caption: string, via: FetchVia, video?: VideoRef): FetchOutcome => ({ ok: true, caption, via, ms: Date.now() - t0, cost_usd: cost, ...(video ? { video } : {}) });

  const disabled = fetchDisabled(platform, env);
  if (disabled) return fail(disabled);
  const signal = AbortSignal.timeout(timeoutMs);
  const token = apifyToken(env);
  try {
    if (platform === "pinterest") {
      // Free: the pin page is public. If it is ever blocked, an Apify pin actor is the fallback (not wired up; see docs/capture.md).
      tried.push("pinterest_page");
      const full = await resolveShortLink(url, fetchFn, signal);
      const pin = parseAllowedUrl(full.toString());
      if (!pin || platformOf(pin) !== "pinterest" || pin.hostname === "pin.it") return fail("not_a_post");
      const { title, description, sourceUrl } = parsePin(await pinPage(pin, fetchFn, signal));
      const caption = [title, description].filter((x, i, a) => x && a.indexOf(x) === i).join("\n");
      // The page the pin links to usually holds the real content (recipe, guide, shop). One read, with the linked-site guards.
      let source: PinSource | undefined;
      if (sourceUrl) {
        const page = await readSourcePage(sourceUrl, fetchFn, resolve, Math.min(8000, Math.max(1000, timeoutMs - (Date.now() - t0)))).catch(() => null);
        if (page && (page.linked.length || page.text)) source = { url: page.url, text: page.text, linked: page.linked, ms: page.ms };
      }
      const extra = source ? { source } : {};
      if (!caption && !source) return fail("empty_caption");
      return { ok: true, caption, via: "pinterest_page", ms: Date.now() - t0, cost_usd: 0, ...extra };
    }

    if (platform === "tiktok") {
      const full = await resolveShortLink(url, fetchFn, signal);
      tried.push("tiktok_oembed");
      const title = await tiktokOembed(full, fetchFn, signal).catch(() => "");
      if (title) return okay(title, "tiktok_oembed");
      if (!token) return fail("empty_caption");
      tried.push("apify_tiktok");
      const items = await apifyRun(ACTORS.tiktok, {
        postURLs: [full.toString()],
        resultsPerPage: 1,
        shouldDownloadVideos: false,
        shouldDownloadCovers: false,
        shouldDownloadSlideshowImages: false,
        shouldDownloadAvatars: false,
        shouldDownloadMusicCovers: false,
        downloadSubtitlesOptions: "NEVER_DOWNLOAD_SUBTITLES",
      }, token, fetchFn, signal);
      cost += items.length * ACTORS.tiktok.usdPerResult;
      const text = clean(items[0]?.text);
      return text ? okay(text, "apify_tiktok") : fail(items[0]?.error ? "not_available" : "empty_caption");
    }

    if (!token) return fail("no_token");
    tried.push("apify_instagram");
    const post = new URL(url);
    post.search = ""; // drop share-tracking params (?igsh=…)
    const items = await apifyRun(ACTORS.instagram, {
      directUrls: [post.toString()],
      resultsType: "posts",
      resultsLimit: 1,
      addParentData: false,
    }, token, fetchFn, signal);
    cost += items.length * ACTORS.instagram.usdPerResult;
    // Private posts, login walls and deleted posts come back as an item with `error` (or no item at all).
    const caption = clean(items[0]?.caption);
    // The same result carries the video URL (HAN-88), so keeping it costs nothing extra.
    const video = videoRefFrom(items[0]);
    // Photo and carousel posts: the pictures may hold the real content (HAN-126), so hand their URLs on too.
    const images = imageRefsFrom(items[0]);
    const out = caption ? okay(caption, "apify_instagram", video) : fail(items[0]?.error || !items.length ? "not_available" : "empty_caption", video);
    return images.length ? { ...out, images } : out;
  } catch (e) {
    const name = (e as Error).name;
    return fail(name === "TimeoutError" || name === "AbortError" ? "timeout" : String((e as Error).message ?? e).slice(0, 80));
  }
}
