// HAN-207 "Retry analysis": the retry_video flag and the once-per-link rule.
// Run: node --experimental-strip-types retry.test.ts  (in-memory DB and mocked fetch; no network, no Supabase)
import assert from "node:assert/strict";
import { handle } from "./handler.ts";
import { FakeDb, type Row } from "./fake-db.ts";
import { videoRetryBlock } from "./retry.ts";

// ---------- videoRetryBlock ----------
{
  const needsMore = (reason: string, extra: Row = {}) =>
    ({ status: "pending", error: "needs_capture", raw_content: { fetch: { reason, has_video: true } }, ...extra });
  for (const reason of ["no_items", "empty_caption", "recipe_incomplete"]) assert.equal(videoRetryBlock(needsMore(reason)), null, reason);
  assert.equal(videoRetryBlock(needsMore("no_items", { video_retry_at: "2026-12-14T00:00:00Z" })), "video_retry_used");
  for (const reason of ["image_post", "image_unreadable", "not_available", "timeout", "no_video"]) {
    assert.equal(videoRetryBlock(needsMore(reason)), "video_retry_not_needed", reason);
  }
  // Only needs-more links for now: done, failed (HAN-77's Try again), processing and fresh pending links are not retried.
  for (const [status, error] of [["done", null], ["failed", "timeout"], ["processing", null], ["pending", null]]) {
    assert.equal(videoRetryBlock({ status: status!, error, raw_content: { fetch: { reason: "no_items" } } }), "video_retry_not_needed", `${status}`);
  }
  assert.equal(videoRetryBlock({ status: "pending", error: "needs_capture", raw_content: null }), "video_retry_not_needed");
  assert.equal(videoRetryBlock({ status: "pending", error: "needs_capture", raw_content: { fetch: { reason: "no_items", has_video: false } } }), "no_video");
  // Links from before HAN-207 don't record has_video: the server finds out.
  assert.equal(videoRetryBlock({ status: "pending", error: "needs_capture", raw_content: { fetch: { reason: "no_items" } } }), null);
}

// ---------- handler ----------
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const LA = "00000000-0000-4000-8000-0000000001a0";
const REEL = "https://www.instagram.com/reel/AAA/";
const VIDEO = "https://scontent-lax3-1.cdninstagram.com/v/reel.mp4?sig=1";

function world(link: Row = {}) {
  return new FakeDb({
    links: [{
      id: LA, user_id: A, url: REEL, status: "pending", error: "needs_capture",
      raw_content: { fetch: { reason: "no_items", has_video: true }, caption: "#fyp" }, ...link,
    }],
  }, { "token-a": A, "token-b": B });
}

/** Apify (caption + video URL), the video download, OpenAI transcription, Gemini, and the extraction model. */
function mockFetch(apifyItem: Row = { caption: "#fyp", videoUrl: VIDEO, videoDuration: 30 }) {
  const urls: string[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    if (url.startsWith("https://api.apify.com/")) return Response.json([apifyItem]);
    if (url.startsWith("https://scontent-lax3-1.cdninstagram.com/")) return new Response(new Uint8Array(1000), { headers: { "content-length": "1000" } });
    if (url === "https://api.openai.com/v1/audio/transcriptions") return new Response("Go to Taco Uno in Austin.");
    if (url.startsWith("https://generativelanguage.googleapis.com/")) {
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ speech: "", on_screen_text: "Taco Uno, Austin" }) }] } }] });
    }
    if (url === "https://api.anthropic.com/v1/messages") {
      const user = JSON.parse(String(init?.body)).messages[0].content as string;
      const items = /Taco Uno/.test(user) ? [{ name: "Taco Uno", description: "" }] : [];
      const text = JSON.stringify({ kind: "eats", category: "Restaurants", list_scope: "Austin", tags: [], items });
      return Response.json({ content: [{ type: "text", text }] });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fn, urls };
}

const ENV: Record<string, string> = {
  ANTHROPIC_API_KEY: "k", WEB_SEARCH_ENABLED: "false", APIFY_TOKEN: "t", OPENAI_API_KEY: "o", GEMINI_API_KEY: "g",
};
const call = (db: FakeDb, body: Row, fetchFn: typeof fetch, token = "token-a") =>
  handle(new Request("http://local/process-link", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), {
    db: db as never, env: (k) => ENV[k], fetchFn,
  });
const linkOf = (db: FakeDb) => db.tables.links[0];
const paid = (urls: string[]) => urls.filter((u) => !u.startsWith("https://api.apify.com/"));

// A retry reads both video stages even though the caption is there, files the result, and records its one use.
{
  const db = world();
  const f = mockFetch();
  const r = await call(db, { link_id: LA, retry_video: true }, f.fn);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).status, "done");
  assert.ok(f.urls.includes("https://api.openai.com/v1/audio/transcriptions"), "speech read");
  assert.ok(f.urls.some((u) => u.startsWith("https://generativelanguage.googleapis.com/")), "on-screen text read");
  assert.equal(f.urls.filter((u) => u.startsWith("https://scontent")).length, 1, "one download for both");
  const link = linkOf(db);
  assert.equal(link.status, "done");
  assert.ok(link.video_retry_at, "use recorded");
  assert.equal((link.raw_content as { fetch: Row }).fetch.retry_video, true);
  assert.ok(db.writes.some((w) => w.table === "rpc:claim_stash_allowance"), "allowance checked");
  assert.ok(db.writes.some((w) => w.table === "rpc:claim_process_quota"), "quota checked");

  // Once only: even if the link were needs-more again, a second retry is refused before anything runs.
  Object.assign(link, { status: "pending", error: "needs_capture", raw_content: { fetch: { reason: "no_items", has_video: true } } });
  const g = mockFetch();
  const again = await call(db, { link_id: LA, retry_video: true }, g.fn);
  assert.equal(again.status, 409);
  assert.deepEqual(await again.json(), { error: "video_retry_used" });
  assert.equal(g.urls.length, 0, "no outbound calls");
}

// A double tap: one run, one refusal.
{
  const db = world();
  const f = mockFetch();
  const [one, two] = await Promise.all([call(db, { link_id: LA, retry_video: true }, f.fn), call(db, { link_id: LA, retry_video: true }, f.fn)]);
  assert.deepEqual([one.status, two.status].sort(), [200, 409]);
  assert.equal(f.urls.filter((u) => u.startsWith("https://api.apify.com/")).length, 1, "one run");
}

// Still nothing after the video: needs-more again, retry used up, has_video recorded.
{
  const db = world();
  const f = mockFetch();
  const quiet = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://api.openai.com/v1/audio/transcriptions") return new Response("");
    if (url.startsWith("https://generativelanguage.googleapis.com/")) return Response.json({ candidates: [{ content: { parts: [{ text: "{}" }] } }] });
    return f.fn(input, init);
  }) as typeof fetch;
  const r = await call(db, { link_id: LA, retry_video: true }, quiet);
  assert.deepEqual(await r.json(), { status: "needs_capture", reason: "no_items" });
  const link = linkOf(db);
  assert.equal(link.error, "needs_capture");
  assert.ok(link.video_retry_at);
  assert.deepEqual((link.raw_content as { fetch: Row }).fetch, { via: "apify_instagram", ms: (link.raw_content as { fetch: Row }).fetch.ms, cost_usd: (link.raw_content as { fetch: Row }).fetch.cost_usd, retry_video: true, reason: "no_items", has_video: true });
  assert.equal(videoRetryBlock(link as never), "video_retry_used");
}

// The post no longer has a video: needs-more "no_video", no video calls.
{
  const db = world();
  const f = mockFetch({ caption: "#fyp", type: "Video" });
  const r = await call(db, { link_id: LA, retry_video: true }, f.fn);
  assert.deepEqual(await r.json(), { status: "needs_capture", reason: "no_video" });
  assert.equal(paid(f.urls).length, 0);
  assert.equal((linkOf(db).raw_content as { fetch: Row }).fetch.has_video, false);
}

// No stage got to read the video (too long, provider errors): needs-more again, and the retry is given back.
for (const [name, apify, provider] of [
  ["too long", { caption: "#fyp", videoUrl: VIDEO, videoDuration: 600 }, null],
  ["provider errors", undefined, (url: string) =>
    url === "https://api.openai.com/v1/audio/transcriptions" ? new Response("bad", { status: 400 })
    : url.startsWith("https://generativelanguage.googleapis.com/") ? new Response("no model", { status: 404 }) : null],
] as const) {
  const db = world();
  const f = mockFetch(apify);
  const fn = (async (input: string | URL | Request, init?: RequestInit) => provider?.(String(input)) ?? f.fn(input, init)) as typeof fetch;
  const r = await call(db, { link_id: LA, retry_video: true }, fn);
  assert.deepEqual(await r.json(), { status: "needs_capture", reason: "no_items", video_unread: true }, name);
  const link = linkOf(db);
  assert.equal(link.video_retry_at, null, `${name}: retry given back`);
  const fetch = (link.raw_content as { fetch: Row }).fetch;
  assert.equal(fetch.retry_video, true);
  assert.deepEqual(fetch.video_unread, name === "too long" ? ["too_long", "too_long"] : ["transcribe_400", "vision_404_config"], name);
  assert.equal(videoRetryBlock(link as never), null, `${name}: can retry again`);
}

// One stage heard nothing and the other errored: the video was read, so the retry stays used.
{
  const db = world();
  const f = mockFetch();
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://api.openai.com/v1/audio/transcriptions") return new Response("");
    if (url.startsWith("https://generativelanguage.googleapis.com/")) return new Response("no model", { status: 404 });
    return f.fn(input, init);
  }) as typeof fetch;
  const r = await call(db, { link_id: LA, retry_video: true }, fn);
  assert.deepEqual(await r.json(), { status: "needs_capture", reason: "no_items" });
  assert.ok(linkOf(db).video_retry_at, "used");
  assert.equal((linkOf(db).raw_content as { fetch: Row }).fetch.video_unread, undefined);
}

// Over the monthly allowance: refused before any call, and the retry is given back.
{
  const db = world();
  db.allowance = { allowed: false, reason: "monthly_limit", plan: "free", used: 15, limit: 15 };
  const f = mockFetch();
  const r = await call(db, { link_id: LA, retry_video: true }, f.fn);
  assert.equal(r.status, 429);
  assert.equal(f.urls.length, 0);
  assert.equal(linkOf(db).video_retry_at, null, "not used up");
  assert.equal(linkOf(db).error, "monthly_limit");
}

// Refusals that never claim the link or spend anything.
for (const [name, link, body, token, status, error] of [
  ["not needs-more", { error: null, raw_content: null }, { link_id: LA, retry_video: true }, "token-a", 409, "video_retry_not_needed"],
  ["done", { status: "done", error: null }, { link_id: LA, retry_video: true }, "token-a", 409, "video_retry_not_needed"],
  ["image post", { raw_content: { fetch: { reason: "image_post", has_video: false } } }, { link_id: LA, retry_video: true }, "token-a", 409, "video_retry_not_needed"],
  ["known no video", { raw_content: { fetch: { reason: "no_items", has_video: false } } }, { link_id: LA, retry_video: true }, "token-a", 409, "no_video"],
  ["with captured text", {}, { link_id: LA, retry_video: true, captured: { caption: "Taco Uno" } }, "token-a", 400, undefined],
  ["someone else's link", {}, { link_id: LA, retry_video: true }, "token-b", 404, "link not found"],
] as const) {
  const db = world(link);
  const before = structuredClone(linkOf(db));
  const f = mockFetch();
  const r = await call(db, body, f.fn, token);
  assert.equal(r.status, status, name);
  if (error) assert.equal((await r.json()).error, error, name);
  assert.equal(f.urls.length, 0, `${name}: no outbound calls`);
  assert.deepEqual(linkOf(db), before, `${name}: link untouched`);
}

// Without the flag nothing changes, except needs-more now says whether there is a video to retry.
{
  const db = world({ error: null, raw_content: null });
  const f = mockFetch({ caption: "#fyp" });
  const r = await call(db, { link_id: LA }, f.fn);
  assert.deepEqual(await r.json(), { status: "needs_capture", reason: "no_items" });
  assert.equal((linkOf(db).raw_content as { fetch: Row }).fetch.has_video, false);
  assert.equal(linkOf(db).video_retry_at, undefined);
}

console.log("retry tests passed");
