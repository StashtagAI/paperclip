// process-link request handler, served by index.ts. POST {link_id, captured?:{caption?,transcript?,ocr?}}.
// With captured text (from the capture screen) it extracts from that. Without, it first fetches the post's caption
// (fetch-caption.ts, HAN-18); if that fails or yields no items the link goes back to "pending" with
// error "needs_capture" and the app opens the capture screen. POST {link_id, retry_video:true} is "Retry analysis"
// (HAN-207): a needs-more link is fetched again with both video stages forced on, once per link (retry.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import { processCaptured, type Result } from "./pipeline.ts";
import { publicRaw, SOURCE_CACHE_DAYS, type SourceCache, sourceKey } from "./source-cache.ts";
import { buildContent, type Captured } from "./retrieval.ts";
import { fetchCaption } from "./fetch-caption.ts";
import { parseAllowedUrl, platformOf } from "./url.ts";
import { cachedSearch, type SearchCache, searchFromEnv, stubSearch } from "./search.ts";
import { cachedLookup, lookupFromEnv, type PlaceCache, stubLookup } from "./lookup.ts";
import { claimBlock, errorCode, UNCLAIMABLE } from "./errors.ts";
import { findByName, splitNew } from "./merge.ts";
import { groupRecipes, recipeLacksDetails } from "./recipe-groups.ts";
import { groupShop } from "./shop-groups.ts";
import { ASSISTANT_TOKEN_ERROR, isAssistantToken } from "../_shared/assistant-token.ts";
import { MODEL } from "./extract.ts";
import type { LinkedData, ResolveFn } from "./linked.ts";
import { readImages, storedImageRefs } from "./images.ts";
import { videoReader, type VideoReader, type VideoRef } from "./video.ts";
import { videoRetryBlock } from "./retry.ts";
import { book, bookVideo, costDetail, limitsFromEnv, type Meter, meteredFetch, newMeter } from "./quota.ts";

const CACHE_DAYS = 30;
/** Video skips where the stage did run: the provider answered and found nothing. Any other skip means it never read. */
const VIDEO_EMPTY = ["empty_transcript", "empty_vision"];
const cacheCutoff = () => new Date(Date.now() - CACHE_DAYS * 86_400_000).toISOString();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

export interface HandlerDeps {
  /** service-role client: bypasses RLS, so every row this touches must be checked against the caller */
  db: SupabaseClient;
  env: (k: string) => string | undefined;
  /** outbound HTTP (caption fetch, model, linked sites, lookups); tests pass a mock */
  fetchFn?: typeof fetch;
  /** DNS resolver for linked sites and a pin's source page (tests); defaults to Deno.resolveDns */
  resolveFn?: ResolveFn;
}

interface Run { meter: Meter; record: (() => Promise<void>) | null }

// HAN-37: once a run passes the quota it books its estimated spend ("cost" event) whichever way it ends.
export async function handle(req: Request, deps: HandlerDeps): Promise<Response> {
  const run: Run = { meter: newMeter(), record: null };
  try {
    return await handleRun(req, deps, run);
  } finally {
    await run.record?.();
  }
}

/** Logs the alert and, when ALERT_WEBHOOK_URL is set (Slack-style incoming webhook), posts it there. Never throws. */
async function sendAlert(env: HandlerDeps["env"], fetchFn: typeof fetch, kind: string, userId: string, q: Record<string, unknown>) {
  const text = `StashtagAI process-link alert: ${kind} (user ${userId.slice(0, 8)}, ${q.hour_runs} runs in the last hour, `
    + `$${Number(q.user_usd).toFixed(2)} this user / $${Number(q.all_usd).toFixed(2)} all users today)`;
  console.error(`[process-link] ALERT ${text}`);
  const hook = env("ALERT_WEBHOOK_URL");
  if (!hook) return;
  try {
    await fetchFn(hook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(5000) });
  } catch { /* alerting is best-effort */ }
}

async function handleRun(req: Request, { db, env, fetchFn = fetch, resolveFn }: HandlerDeps, run: Run): Promise<Response> {
  const { link_id, captured: sent, retry_video } = await req.json().catch(() => ({}));
  if (typeof link_id !== "string" || !UUID.test(link_id)) return json({ error: "link_id required" }, 400);
  const retryVideo = retry_video === true;
  // A retry reads the post itself; text from the phone goes through the capture screen's Build card instead.
  if (retryVideo && sent !== undefined) return json({ error: "retry_video takes no captured text" }, 400);

  const { data: link, error: le } = await db.from("links").select("id,url,user_id,status,error,raw_content,video_retry_at").eq("id", link_id).single();
  if (le || !link) return json({ error: "link not found" }, 404);
  // The app calls this directly with the user's session (HAN-7). verify_jwt only proves the token is valid (the anon
  // key is too), so check that the caller owns the link before spending model/lookup calls or touching its rows.
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (isAssistantToken(token)) return json({ error: ASSISTANT_TOKEN_ERROR }, 403);
  const { data: auth } = await db.auth.getUser(token);
  if (!auth?.user || auth.user.id !== link.user_id) return json({ error: "link not found" }, 404);

  const t00 = Date.now();
  // Best-effort stage log; never lets logging break processing.
  const event = async (stage: string, ok: boolean, ms: number | undefined, detail: Record<string, unknown> = {}) => {
    // process_events go when the user deletes the link, so the outcome also goes to the function log.
    if (stage === "final") console.log(`[process-link] final ${JSON.stringify({ link_id, ok, ms, ...detail })}`);
    try { await db.from("process_events").insert({ link_id, user_id: link.user_id, source: "function", stage, ok, ms, detail }); } catch { /* ignore */ }
  };
  const pending: Promise<void>[] = [];
  // raw_content.stage tells the card screen which step it's on (HAN-42): "finding" once the text is in, "filing" once
  // the model has answered and place lookups start. Writes are chained so they land in order, and only while the row is
  // still "processing" so a late one can't overwrite the finished row.
  let raw: Record<string, unknown> = {};
  let stageWrites = Promise.resolve();
  const setStage = (stage: "finding" | "filing") => {
    raw = { ...raw, reading: false, stage };
    const next = raw;
    stageWrites = stageWrites.then(async () => {
      try { await db.from("links").update({ raw_content: next }).eq("id", link_id).eq("status", "processing"); } catch { /* best-effort */ }
    });
    pending.push(stageWrites);
  };
  const STAGE_AFTER: Record<string, "finding" | "filing"> = { captured: "finding", extract: "filing" };
  const sink = (...a: Parameters<typeof event>) => {
    pending.push(event(...a));
    if (a[1] && STAGE_AFTER[a[0]]) setStage(STAGE_AFTER[a[0]]);
  };
  const fail = async (code: string, http = 200, patch: Record<string, unknown> = {}) => {
    await Promise.allSettled(pending);
    await event("final", false, Date.now() - t00, { status: "failed", error: code });
    await db.from("links").update({ status: "failed", error: code, ...patch }).eq("id", link_id);
    return json({ status: "failed", error: code }, http);
  };

  // Server-side re-validation: never trust the client check.
  const postUrl = parseAllowedUrl(link.url);
  if (!postUrl) return await fail("url_not_allowed");
  const retryBlock = retryVideo ? videoRetryBlock(link) : null;
  if (retryBlock) return json({ error: retryBlock }, 409);
  // HAN-126: the phone read an image post's pictures on-device and got too little, so ask for the vision read. The
  // images are the ones stored from the fetch (never a client-sent URL).
  const wantImages = (sent as { read_images?: unknown } | undefined)?.read_images === true;
  const fetching = retryVideo || (!buildContent(link.url, sent) && !wantImages);
  // Atomic claim: a double tap (or a retry while a run is in flight) must not start a second run.
  // raw_content.reading lets the app show "Reading the post…" until the caption is in. With captured text the earlier
  // raw_content (the fetched caption the capture screen pre-fills from) is kept, minus any stage from a previous run.
  raw = fetching ? { reading: true, stage: "reading" } : { ...(link.raw_content ?? {}), reading: false, stage: "finding" };
  // A retry also takes its one use here, only while it is unused and the link still needs more (HAN-207).
  let claim = db.from("links")
    .update({ status: "processing", error: null, raw_content: raw, ...(retryVideo ? { video_retry_at: new Date().toISOString() } : {}) })
    .eq("id", link_id).not("status", "in", `(${UNCLAIMABLE.join(",")})`);
  if (retryVideo) claim = claim.is("video_retry_at", null).eq("status", "pending").eq("error", "needs_capture");
  const { data: claimed } = await claim.select("id");
  if (!claimed?.length) {
    // A done link is never re-run: each run can spend on extraction, Places and web search for up to MAX_ITEMS items.
    // To read a post again the user adds it again, which creates a new link and goes through the quota (HAN-37).
    return json({ error: claimBlock(link.status) ?? (retryVideo ? "video_retry_used" : "already_processing") }, 409);
  }
  // Refused before anything was spent (allowance, quota): give the retry back so it can be used once that clears.
  const unspent = retryVideo ? { video_retry_at: null } : {};

  // HAN-132: the plan's monthly stash allowance (free cap, Premium fair-use ceiling), before any paid call. Fails closed.
  const { data: allowance, error: ae } = await db.rpc("claim_stash_allowance", { p_user: link.user_id, p_link: link_id });
  if (ae || !allowance) {
    console.error(`[process-link] allowance check failed: ${ae?.message}`);
    return await fail("quota_unavailable", 200, unspent);
  }
  if (!allowance.allowed) {
    await event("allowance", false, undefined, allowance);
    return await fail("monthly_limit", 429, unspent);
  }

  // HAN-129: a post someone already stashed is read once. Only for runs the server fetches itself: text the user sent
  // is never served to anyone else. A hit spends nothing, so it skips the quota (a cost event of $0 is still booked).
  const srcKey = sourceKey(postUrl);
  const sourceCache: SourceCache = {
    async get(key) {
      const { data } = await db.from("source_extractions").select("extraction,raw_content").eq("source_key", key)
        .gt("created_at", new Date(Date.now() - SOURCE_CACHE_DAYS * 86_400_000).toISOString()).maybeSingle();
      return data ? { extraction: data.extraction, raw_content: data.raw_content } : null;
    },
    async set(key, v) {
      await db.from("source_extractions").upsert({ source_key: key, extraction: v.extraction, raw_content: v.raw_content, created_at: new Date().toISOString() });
    },
  };
  let hit = null as Awaited<ReturnType<SourceCache["get"]>>;
  if (fetching) {
    try { hit = await sourceCache.get(srcKey); } catch { /* a cache error is a miss */ }
    await event("source_cache", true, undefined, { hit: !!hit, platform: platformOf(postUrl) });
  }

  // Rate limit and daily caps, before any paid call. Fails closed: no quota answer, no spend.
  const limits = limitsFromEnv(env);
  if (!hit) {
    const { data: q, error: qe } = await db.rpc("claim_process_quota", {
      p_user: link.user_id, p_link: link_id, p_per_hour: limits.perHour,
      p_user_daily_usd: limits.userDailyUsd, p_global_daily_usd: limits.globalDailyUsd,
    });
    if (qe || !q) {
      console.error(`[process-link] quota check failed: ${qe?.message}`);
      return await fail("quota_unavailable", 200, unspent);
    }
    if (q.alert) await sendAlert(env, fetchFn, q.alert, link.user_id, q);
    if (!q.allowed) return await fail(q.reason, 429, unspent);
  }
  const meter = run.meter;
  run.record = () => event("cost", meter.refused === 0, undefined, costDetail(meter));
  // Paid calls go through the meter; past the run budget they are refused (search/Places skip, extraction fails).
  const paidFetch = meteredFetch(meter, limits.runUsd, fetchFn);

  // Stages that got an answer from the video (text, or a provider that heard/saw nothing), and why the others didn't.
  const videoRead: string[] = [];
  const videoSkips: string[] = [];
  // Back to "pending" so the capture screen takes over, keeping whatever caption we got to pre-fill it.
  const needsCapture = async (reason: string, fetch: Record<string, unknown>, caption?: string) => {
    // A retry where no video stage got to read anything (too long, provider error, no key…) is given back: our side
    // failed, not the post. video_unread says why, so the app can say so and offer the retry again later.
    const giveBack = retryVideo && !!video && videoRead.length === 0;
    await Promise.allSettled(pending);
    await event("final", true, Date.now() - t00, { status: "needs_capture", reason, ...(giveBack ? { video_unread: videoSkips } : {}) });
    await db.from("links").update({
      status: "pending",
      error: "needs_capture",
      // has_video: whether Retry analysis (HAN-207) has a video to read.
      raw_content: { fetch: { ...fetch, reason, has_video: !!video, ...(retryVideo ? { retry_video: true } : {}), ...(giveBack ? { video_unread: videoSkips } : {}) }, caption: caption ?? null, caption_source: caption ? "fetched" : null },
      ...(giveBack ? { video_retry_at: null } : {}),
    }).eq("id", link_id);
    return json({ status: "needs_capture", reason, ...(giveBack ? { video_unread: true } : {}) });
  };

  let captured = sent;
  let fetched: Record<string, unknown> | null = null;
  let video: VideoRef | undefined;
  let pinLinked: LinkedData[] = [];
  if (hit) {
    fetched = { via: "source_cache", ms: 0, cost_usd: 0 };
  } else if (fetching) {
    const f = await fetchCaption(postUrl, env, paidFetch, undefined, resolveFn);
    book(meter, f.cost_usd);
    video = f.video;
    const detail = { platform: platformOf(postUrl), cost_usd: f.cost_usd, ...(f.ok ? { via: f.via, caption_chars: f.caption.length } : { reason: f.reason, tried: f.tried }), has_video: !!f.video,
      ...(platformOf(postUrl) === "pinterest" ? { source_url: f.source?.url ?? null, source_chars: f.source?.text.length ?? 0, source_linked: f.source?.linked.length ?? 0, source_ms: f.source?.ms ?? null } : {}) };
    await event("fetch_caption", f.ok, f.ms, detail);
    console.log(`[process-link] fetch_caption ${JSON.stringify({ ok: f.ok, ms: f.ms, ...detail })}`);
    // Photo/carousel post (HAN-126): the pictures hold the list, so the phone reads them first (on-device OCR), and a
    // server vision read follows only if that gets too little. Keep the URLs on the link for both steps.
    if (f.images?.length && (f.ok || f.reason === "empty_caption")) {
      return await needsCapture("image_post", { ms: f.ms, cost_usd: f.cost_usd, tried: f.ok ? ["apify_instagram"] : f.tried, images: f.images }, f.ok ? f.caption : undefined);
    }
    if (!f.ok && !(f.reason === "empty_caption" && f.video)) return await needsCapture(f.reason, { ms: f.ms, cost_usd: f.cost_usd, tried: f.tried });
    fetched = { via: f.ok ? f.via : "apify_instagram", ms: f.ms, cost_usd: f.cost_usd };
    captured = f.ok ? { caption: f.caption, ...(f.source?.text ? { source: f.source.text } : {}) } : {};
    pinLinked = f.source?.linked ?? [];
  }

  if (wantImages) {
    const stored = storedImageRefs((link.raw_content as { fetch?: { images?: unknown } } | null)?.fetch?.images);
    const had = (link.raw_content as { caption?: string } | null)?.caption ?? undefined;
    const v = await readImages(stored, env, env("ANTHROPIC_API_KEY"), MODEL, paidFetch, fetchFn, limits.runUsd);
    await event("image_vision", "captured" in v, "captured" in v ? v.ms : undefined, "captured" in v
      ? { images: v.images, cost_usd: v.cost_usd, ocr_chars: v.captured.ocr?.length ?? 0 }
      : { reason: v.skipped, images: stored.length });
    const sentText = (sent ?? {}) as Captured;
    const ocr = [sentText.ocr, "captured" in v ? v.captured.ocr : undefined].filter(Boolean).join("\n") || undefined;
    captured = { ...(had ? { caption: had } : {}), ...sentText, ...(ocr ? { ocr } : {}) };
    if (!buildContent(link.url, captured)) return await needsCapture("image_unreadable", { images: stored }, had);
  }

  // HAN-88: read the video when the caption is empty or names nothing. Transcript first (cheap); the video model
  // (also reads on-screen text) only if the transcript gave no items. One download serves both. Plain fetch, not the
  // metered one: these hosts are priced here and booked with bookVideo.
  const reader: VideoReader = videoReader(video, env, fetchFn);
  const videoTried = new Set<string>();
  const readVideo = async (via: "transcribe" | "vision") => {
    videoTried.add(via);
    const before = reader.spent();
    const v = await reader.read(via);
    bookVideo(meter, reader.spent() - before);
    await event(`video_${via}`, "via" in v, "via" in v ? v.ms : undefined, "via" in v
      ? { cost_usd: v.cost_usd, transcript_chars: v.captured.transcript?.length ?? 0, ocr_chars: v.captured.ocr?.length ?? 0 }
      : { reason: v.skipped, cost_usd: reader.spent() - before, ...(v.detail ? { detail: v.detail } : {}) });
    if (!("via" in v)) {
      (VIDEO_EMPTY.includes(v.skipped) ? videoRead : videoSkips).push(v.skipped);
      return false;
    }
    videoRead.push(via);
    captured = { ...(captured as Record<string, unknown> ?? {}), ...v.captured };
    fetched = { ...fetched, video: via, video_cost_usd: reader.spent() };
    return true;
  };
  if (retryVideo && !hit) {
    // Retry analysis (HAN-207): both stages whatever the caption says. A post with no readable video stays needs-more.
    fetched = { ...fetched, retry_video: true };
    await event("retry_video", !!video, undefined, { has_video: !!video });
    if (!video) return await needsCapture("no_video", fetched, (captured as { caption?: string }).caption);
    await readVideo("transcribe");
    await readVideo("vision");
  } else if (fetching && !hit) {
    if (!(captured as { caption?: string }).caption) await readVideo("transcribe");
    if (!Object.keys(captured ?? {}).length) await readVideo("vision");
  }
  if (fetching && !hit && !Object.keys(captured ?? {}).length) {
    return await needsCapture("empty_caption", { ms: 0, cost_usd: meter.usd, tried: ["apify_instagram"] });
  }

  // Keyed by normalized "name + list scope"; stores the resolved place incl. place id.
  const cache: PlaceCache = {
    async get(key) {
      const { data } = await db.from("place_lookups").select("place_id,name,address,lat,lng,maps_uri").eq("query_key", key).gt("created_at", cacheCutoff()).maybeSingle();
      return data ? { placeId: data.place_id, name: data.name, address: data.address, lat: data.lat ?? undefined, lng: data.lng ?? undefined, mapsUri: data.maps_uri ?? undefined } : null;
    },
    async set(key, p) {
      await db.from("place_lookups").upsert({ query_key: key, place_id: p.placeId, name: p.name, address: p.address, lat: p.lat, lng: p.lng, maps_uri: p.mapsUri, source: "places_api", created_at: new Date().toISOString() });
    },
  };
  // Search results are steered by caption text, so they are cached per user: one user's caption can't plant steps or
  // addresses in another user's cards. Entries expire (CACHE_DAYS) and record where they came from.
  const sCache: SearchCache = {
    async get(key) {
      const { data } = await db.from("search_lookups").select("fill").eq("query_key", `${link.user_id}:${key}`).gt("created_at", cacheCutoff()).maybeSingle();
      return data?.fill ?? null;
    },
    async set(key, fill) {
      await db.from("search_lookups").upsert({ query_key: `${link.user_id}:${key}`, user_id: link.user_id, source: "web_search", fill, created_at: new Date().toISOString() });
    },
  };
  const sBase = searchFromEnv(env, paidFetch);
  const base = lookupFromEnv(env, paidFetch);
  try {
    const pdeps = { apiKey: env("ANTHROPIC_API_KEY")!, fetchFn: paidFetch, lookup: base === stubLookup ? base : cachedLookup(base, cache), search: sBase === stubSearch ? sBase : cachedSearch(sBase, sCache), linked: pinLinked, resolveFn, log: (m) => console.log(`[process-link] ${m}`), event: sink, deadline: t00 + 110_000 };
    let r: Result = hit ? { ok: true, extraction: hit.extraction, raw_content: { ...hit.raw_content } } : await processCaptured(link.url, captured, pdeps);
    // Caption (or transcript) named nothing, or named a recipe with no ingredients or steps (HAN-204): try the next,
    // dearer video stage once, then re-extract. A transcript that failed or came back empty still leaves the video
    // model, which hears the audio too and reads on-screen text. A retry has read both already.
    const thin = (x: Result) => x.ok && ("unsorted" in x || recipeLacksDetails(x.extraction));
    while (fetching && !hit && !retryVideo && r.ok && thin(r) && video) {
      const hasTranscript = !!(captured as { transcript?: string })?.transcript;
      const hasOcr = !!(captured as { ocr?: string })?.ocr;
      const via = hasTranscript || videoTried.has("transcribe") ? "vision" : "transcribe";
      if (hasOcr || videoTried.has(via)) break;
      if (!(await readVideo(via))) continue;
      r = await processCaptured(link.url, captured, pdeps);
    }
    if (!r.ok) return await fail(errorCode(r.error).code);
    // A fetched caption that names nothing (only hashtags, "recipe in bio"…): let the user add what the video says.
    if (fetched && "unsorted" in r) return await needsCapture("no_items", fetched, (captured as { caption?: string }).caption);
    // A recipe with no ingredients or steps after the video was read is not a success: "needs more", not "done".
    if (fetched && recipeLacksDetails(r.extraction)) return await needsCapture("recipe_incomplete", fetched, (captured as { caption?: string }).caption);
    // Server-fetched text only (see source-cache.ts); a failed write never fails the run.
    // A run that hit its budget skipped Places/search; do not hand that degraded result to everyone for 30 days.
    if (fetching && !hit && !("unsorted" in r) && meter.refused === 0) {
      try { await sourceCache.set(srcKey, { extraction: r.extraction, raw_content: publicRaw(r.raw_content) }); } catch { /* best-effort */ }
    }
    if (fetched) r.raw_content = { ...r.raw_content, caption_source: "fetched", fetch: fetched };
    if ("unsorted" in r) {
      // Unsorted bucket: done + no items + raw_content.unsorted, no empty category/list created.
      await db.from("links").update({ status: "done", error: null, raw_content: r.raw_content, processed_at: new Date().toISOString() }).eq("id", link_id);
      await Promise.allSettled(pending);
      await event("final", true, Date.now() - t00, { status: "done", items: 0, unsorted: true });
      return json({ status: "done", items: 0, unsorted: true });
    }
    const ex = groupShop(groupRecipes(r.extraction));

    // Merge into existing category/list/items, matching names case-insensitively (merge.ts).
    const { data: cats, error: cle } = await db.from("categories").select("id,name").eq("user_id", link.user_id).eq("kind", ex.kind);
    if (cle) throw cle;
    let cat = findByName(cats ?? [], ex.category);
    if (!cat) {
      const { data, error } = await db.from("categories")
        .upsert({ user_id: link.user_id, kind: ex.kind, name: ex.category }, { onConflict: "user_id,kind,name" })
        .select("id,name").single();
      if (error) throw error;
      cat = data;
    }
    const scope = ex.list_scope ?? ex.category;
    const { data: lists, error: lle } = await db.from("lists").select("id,name,tags").eq("category_id", cat!.id);
    if (lle) throw lle;
    let list = findByName(lists ?? [], scope);
    if (!list) {
      const { data, error } = await db.from("lists")
        .upsert({ user_id: link.user_id, category_id: cat!.id, name: scope, tags: ex.tags }, { onConflict: "user_id,category_id,name" })
        .select("id,name,tags").single();
      if (error) throw error;
      list = data;
    } else if (ex.tags.some((t) => !list!.tags.includes(t))) {
      await db.from("lists").update({ tags: [...new Set([...list.tags, ...ex.tags])] }).eq("id", list.id);
    }
    const { data: existing, error: ee } = await db.from("items").select("name").eq("list_id", list!.id);
    if (ee) throw ee;
    // Items already in the list are kept as they are (no duplicate, no overwrite of the earlier post's details).
    const { fresh, already } = splitNew(ex.items, (existing ?? []).map((i) => i.name));
    if (fresh.length) {
      const { error: ie } = await db.from("items").upsert(
        fresh.map(({ name, description, address, lat, lng }) => ({ name, description, address, lat, lng, list_id: list!.id, link_id, user_id: link.user_id })),
        { onConflict: "list_id,name", ignoreDuplicates: true },
      );
      if (ie) throw ie;
    }
    // HAN-132: one stash used this month. Kept when the stash is later deleted; a not-sorted run isn't counted.
    const { error: ue } = await db.from("stash_usage").upsert({ user_id: link.user_id, link_id }, { onConflict: "link_id", ignoreDuplicates: true });
    if (ue) console.error(`[process-link] stash_usage: ${ue.message}`);
    await db.from("links").update({
      status: "done",
      error: null,
      tags: ex.tags,
      raw_content: { ...r.raw_content, list_id: list!.id, already_listed: already, ...(ex.alt_kind ? { alt_kind: ex.alt_kind } : {}) },
      processed_at: new Date().toISOString(),
    }).eq("id", link_id);
    await Promise.allSettled(pending);
    await event("final", true, Date.now() - t00, { status: "done", items: fresh.length, already_listed: already.length });
    return json({ status: "done", items: fresh.length, already_listed: already.length, list_id: list!.id });
  } catch (e) {
    const { code, detail } = errorCode(e);
    console.error(`[process-link] run failed: ${detail}`);
    return await fail(code);
  }
}
