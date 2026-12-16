// Run: node --experimental-strip-types video.test.ts  (fetch is mocked; no network)
import assert from "node:assert/strict";
import { allowedVideoUrl, expectedItemsFrom, localReadThin, mergeCaptured, videoReader, videoRefFrom } from "./video.ts";

const env = (o: Record<string, string>) => (k: string) => o[k];
const V = "https://scontent-lax3-1.cdninstagram.com/v/reel.mp4?sig=1";
const mp4 = () => new Response(new Uint8Array(1000), { headers: { "content-length": "1000" } });
function mock(routes: [RegExp, () => Response][]) {
  const calls: string[] = [];
  const fn = (async (input: string | URL | Request) => {
    const u = String(input);
    calls.push(u);
    const r = routes.find(([re]) => re.test(u));
    if (!r) throw new Error(`unexpected fetch ${u}`);
    return r[1]();
  }) as typeof fetch;
  return { fn, calls };
}
const gem = (o: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] }));

// URL allowlist: Instagram CDN over https only
assert.ok(allowedVideoUrl(V));
for (const bad of ["http://x.cdninstagram.com/a", "https://evil.com/a", "https://cdninstagram.com.evil.com/a", "https://u@x.fbcdn.net/a", "https://x.fbcdn.net:8443/a", "file:///etc/passwd", 5]) assert.equal(allowedVideoUrl(bad), null, String(bad));
assert.deepEqual(videoRefFrom({ videoUrl: V, videoDuration: 31.5 }), { url: V, durationSec: 31.5 });
assert.equal(videoRefFrom({ videoUrl: "https://evil.com/a" }), undefined);

const keys = env({ OPENAI_API_KEY: "o", GEMINI_API_KEY: "g" });
const ref = { url: V, durationSec: 40 };

// A: transcript; no network until a key and an allowed video exist
{
  const m = mock([[/cdninstagram/, mp4], [/api\.openai\.com/, () => new Response("Number one is Baccarat Rouge 540.\n")]]);
  const r = await videoReader(ref, keys, m.fn).read("transcribe");
  assert.ok("via" in r);
  assert.equal("via" in r && r.captured.transcript, "Number one is Baccarat Rouge 540.");
  assert.ok("via" in r && r.cost_usd > 0 && r.cost_usd < 0.10);
}
for (const [name, e, v, why] of [
  ["kill switch", env({ ...{ OPENAI_API_KEY: "o" }, LINK_FETCH_VIDEO: "false" }), ref, "disabled"],
  ["no key", env({}), ref, "no_key"],
  ["no video", keys, undefined, "no_video"],
  ["too long", keys, { url: V, durationSec: 181 }, "too_long"],
  ["unknown duration", keys, { url: V }, "duration_unknown"],
  ["bad host", keys, { url: "https://evil.com/a", durationSec: 5 }, "no_video"],
] as const) {
  const m = mock([]);
  const r = await videoReader(v, e, m.fn).read("transcribe");
  assert.deepEqual(r, { skipped: why }, name);
  assert.equal(m.calls.length, 0, name);
}

// redirects are not followed; oversized and failed downloads are skipped without a paid call
{
  const m = mock([[/cdninstagram/, () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } })]]);
  assert.deepEqual(await videoReader(ref, keys, m.fn).read("transcribe"), { skipped: "download_failed" });
  const big = mock([[/cdninstagram/, () => new Response(new Uint8Array(10), { headers: { "content-length": String(60 * 1024 * 1024) } })]]);
  assert.deepEqual(await videoReader(ref, keys, big.fn).read("transcribe"), { skipped: "download_failed" });
  assert.equal(big.calls.length, 1);
}

// B after A: one download for both, speech + on-screen text come back split, empty answers are skips
{
  const m = mock([[/cdninstagram/, mp4], [/api\.openai\.com/, () => new Response("")], [/generativelanguage/, () => gem({ speech: "my top five", on_screen_text: "1. Layton  2. Sauvage" })]]);
  const rd = videoReader(ref, keys, m.fn);
  assert.deepEqual(await rd.read("transcribe"), { skipped: "empty_transcript" });
  const r = await rd.read("vision");
  assert.ok("via" in r);
  assert.deepEqual("via" in r && r.captured, { transcript: "my top five", ocr: "1. Layton  2. Sauvage" });
  assert.equal(m.calls.filter((u) => /cdninstagram/.test(u)).length, 1);
  assert.ok(rd.spent() > 0 && rd.spent() <= 0.10);
  const e = mock([[/cdninstagram/, mp4], [/generativelanguage/, () => gem({ speech: "", on_screen_text: "" })]]);
  assert.deepEqual(await videoReader(ref, keys, e.fn).read("vision"), { skipped: "empty_vision" });
}

// API errors never throw
{
  const m = mock([[/cdninstagram/, mp4], [/api\.openai\.com/, () => new Response("no", { status: 429 })]]);
  assert.deepEqual(await videoReader(ref, keys, m.fn).read("transcribe"), { skipped: "transcribe_429", detail: "no" });
}
// Gemini default is the 3.5 flash-lite model; a list answer is merged, not a crash
{
  const m = mock([[/cdninstagram/, mp4], [/generativelanguage/, () => gem([{ speech: "a", on_screen_text: "x" }, { speech: "b", on_screen_text: "" }])]]);
  const r = await videoReader(ref, keys, m.fn).read("vision");
  assert.deepEqual("via" in r && r.captured, { transcript: "a\nb", ocr: "x" });
  assert.ok(m.calls.some((u) => u.includes("models/gemini-3.5-flash-lite:")));
}

const PC_TEXT = Array.from({ length: 12 }, (_, i) => `${i + 1}. Sereni Tea number ${i + 1} by House`).join("\n");
// Home PC first for the vision stage (HAN-204): free, falls back to Gemini when off, busy, slow, erroring or empty
{
  const local = env({ ...{ OPENAI_API_KEY: "o", GEMINI_API_KEY: "g" }, LOCAL_VIDEO_URL: "https://pc.example.com/", LOCAL_VIDEO_TOKEN: "t", LINK_FETCH_VIDEO_LOCAL: "true" });
  const ok = mock([[/pc\.example\.com\/read/, () => Response.json({ on_screen_text: PC_TEXT })]]);
  const r = await videoReader(ref, local, ok.fn).read("vision");
  assert.deepEqual("via" in r && r.captured, { transcript: undefined, ocr: PC_TEXT });
  assert.equal("via" in r && r.cost_usd, 0);
  assert.equal(ok.calls.length, 1); // no download here, no Gemini
  for (const [name, route] of [["busy", () => new Response("busy", { status: 503 })], ["empty", () => Response.json({ on_screen_text: "" })], ["offline", () => { throw new Error("down"); }]] as const) {
    const m = mock([[/pc\.example\.com/, route], [/cdninstagram/, mp4], [/generativelanguage/, () => gem({ speech: "", on_screen_text: "cloud" })]]);
    const c = await videoReader(ref, local, m.fn).read("vision");
    assert.equal("via" in c && c.captured.ocr, "cloud", name);
  }
  const off = mock([[/cdninstagram/, mp4], [/generativelanguage/, () => gem({ on_screen_text: "cloud" })]]);
  await videoReader(ref, env({ GEMINI_API_KEY: "g", LOCAL_VIDEO_URL: "https://pc.example.com", LOCAL_VIDEO_TOKEN: "t" }), off.fn).read("vision");
  assert.ok(!off.calls.some((u) => u.includes("pc.example.com")), "flag off");
}

// Thin PC read (HAN-223): under 300 chars or fewer lines than the caption's list size goes on to Gemini; the PC text is kept if Gemini does no better
{
  const local = env({ ...{ OPENAI_API_KEY: "o", GEMINI_API_KEY: "g" }, LOCAL_VIDEO_URL: "https://pc.example.com/", LOCAL_VIDEO_TOKEN: "t", LINK_FETCH_VIDEO_LOCAL: "true" });
  const thin = "Amouage Decision\nByredo Bal d'Afrique";
  const full = Array.from({ length: 10 }, (_, i) => `${i + 1}. Fragrance number ${i + 1} by Some House`).join("\n");
  assert.equal(expectedItemsFrom("10 Fragrances Every Man Needs"), 10);
  assert.equal(expectedItemsFrom("a 50 ml bottle, 2025 picks"), undefined);
  assert.ok(localReadThin(thin));
  assert.ok(!localReadThin(full, 10));
  assert.ok(localReadThin(full, 12));
  const m = mock([[/pc\.example\.com/, () => Response.json({ on_screen_text: thin })], [/cdninstagram/, mp4], [/generativelanguage/, () => gem({ speech: "", on_screen_text: full })]]);
  const r = await videoReader(ref, local, m.fn).read("vision", { expectedItems: 10 });
  assert.equal("via" in r && r.reader, "gemini");
  assert.equal("via" in r && r.captured.ocr, full);
  const bad = mock([[/pc\.example\.com/, () => Response.json({ on_screen_text: thin })], [/cdninstagram/, mp4], [/generativelanguage/, () => new Response("x", { status: 500 })]]);
  const k = await videoReader(ref, local, bad.fn).read("vision", { expectedItems: 10 });
  assert.equal("via" in k && k.reader, "local");
  const good = mock([[/pc\.example\.com/, () => Response.json({ on_screen_text: full })]]);
  const g = await videoReader(ref, local, good.fn).read("vision", { expectedItems: 10 });
  assert.equal("via" in g && g.reader, "local");
  assert.equal(good.calls.length, 1);
}

// HAN-223: 180 s is readable by both stages and stays under the $0.10 cap
{
  const long = { url: V, durationSec: 180 };
  const m = mock([[/cdninstagram/, mp4], [/api\.openai\.com/, () => new Response("")], [/generativelanguage/, () => gem({ speech: "s", on_screen_text: "t" })]]);
  const rd = videoReader(long, keys, m.fn);
  await rd.read("transcribe");
  assert.ok("via" in await rd.read("vision"));
  assert.ok(rd.spent() > 0.03 && rd.spent() < 0.05, String(rd.spent())); // ~$0.018 + ~$0.020
}

// HAN-223: a 404 is a configuration error: logged loudly, reason says so, body kept; a stale GEMINI_MODEL falls back to the default
{
  const logged: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { logged.push(a.join(" ")); };
  try {
    const m = mock([[/cdninstagram/, mp4], [/generativelanguage/, () => new Response("models/x is not found", { status: 404 })]]);
    assert.deepEqual(await videoReader(ref, keys, m.fn).read("vision"), { skipped: "vision_404_config", detail: "models/x is not found" });
    assert.ok(logged.some((l) => l.includes("CONFIG ERROR")));
    let n = 0;
    const f = mock([[/cdninstagram/, mp4], [/generativelanguage/, () => (n++ === 0 ? new Response("gone", { status: 404 }) : gem({ on_screen_text: "ok" }))]]);
    const r = await videoReader(ref, env({ GEMINI_API_KEY: "g", GEMINI_MODEL: "gemini-old" }), f.fn).read("vision");
    assert.equal("via" in r && r.captured.ocr, "ok");
    assert.ok(f.calls.some((u) => u.includes("models/gemini-old:")) && f.calls.some((u) => u.includes("models/gemini-3.5-flash-lite:")));
  } finally { console.error = orig; }
}

// HAN-223: transcription 4xx keeps the response body, and the request names the model
{
  const orig = console.error;
  console.error = () => {};
  try {
    const m = mock([[/cdninstagram/, mp4], [/api\.openai\.com/, () => new Response('{"error":{"message":"Audio file might be corrupted or unsupported"}}', { status: 400 })]]);
    const rd = videoReader(ref, keys, m.fn);
    const r = await rd.read("transcribe");
    assert.deepEqual(r, { skipped: "transcribe_400", detail: '{"error":{"message":"Audio file might be corrupted or unsupported"}}' });
    assert.equal(rd.spent(), 0); // a rejected request is not billed
    const m5 = mock([[/cdninstagram/, mp4], [/api\.openai\.com/, () => new Response("busy", { status: 503 })]]);
    const rd5 = videoReader(ref, keys, m5.fn);
    await rd5.read("transcribe");
    assert.ok(rd5.spent() > 0); // a 5xx may have done the work: keep it booked
  } finally { console.error = orig; }
}

// HAN-223: videos over maxVisionBytes go through the Files API, not inline data; over 25 MB is not sent to transcription
{
  const bigVideo = () => new Response(new Uint8Array(15 * 1024 * 1024), { headers: { "content-length": String(15 * 1024 * 1024) } });
  let body = "";
  const calls: string[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = String(input);
    calls.push(u);
    if (/cdninstagram/.test(u)) return bigVideo();
    if (u.endsWith("/upload/v1beta/files")) return new Response("{}", { headers: { "x-goog-upload-url": "https://generativelanguage.googleapis.com/upload/v1beta/files/abc?upload_id=1" } });
    if (u.includes("upload_id=1")) return Response.json({ file: { name: "files/abc", uri: "https://generativelanguage.googleapis.com/v1beta/files/abc", state: "ACTIVE" } });
    body = String(init?.body);
    return gem({ speech: "s", on_screen_text: "t" });
  }) as typeof fetch;
  const r = await videoReader(ref, keys, fn).read("vision");
  assert.ok("via" in r, JSON.stringify(r));
  assert.ok(body.includes("file_data") && body.includes("files/abc") && !body.includes("inline_data"));
  assert.equal(calls.filter((u) => u.includes("generateContent")).length, 1);
  const huge = mock([[/cdninstagram/, () => new Response(new Uint8Array(26 * 1024 * 1024), { headers: { "content-length": String(26 * 1024 * 1024) } })]]);
  assert.deepEqual(await videoReader(ref, keys, huge.fn).read("transcribe"), { skipped: "too_large" });
  assert.equal(huge.calls.length, 1);
}
console.log("video tests passed");

// Vision after speech keeps the transcript (HAN-223: 2610 chars of speech were erased by `transcript: undefined`)
assert.deepEqual(mergeCaptured({ caption: "c", transcript: "t" }, { transcript: undefined, ocr: "o" }), { caption: "c", transcript: "t", ocr: "o" });
assert.deepEqual(mergeCaptured(undefined, { transcript: "t" }), { transcript: "t" });
