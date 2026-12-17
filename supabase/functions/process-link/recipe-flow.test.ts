// HAN-204: a recipe reel whose caption gave no ingredients or steps reads the video, and a failed transcript still
// leaves the video model. Run: node --experimental-strip-types recipe-flow.test.ts  (in-memory DB, mocked fetch)
import assert from "node:assert/strict";
import { handle } from "./handler.ts";
import { FakeDb, type Row } from "./fake-db.ts";
import { ground } from "./extract.ts";

const A = "00000000-0000-4000-8000-00000000000a";
const LA = "00000000-0000-4000-8000-0000000001a0";
const REEL = "https://www.instagram.com/reel/AAA/";
const VIDEO = "https://scontent-lax3-1.cdninstagram.com/v/reel.mp4?sig=1";
const CAPTION = "Garlic butter noodles 🍜 so good, save this!";

const world = () => new FakeDb({ links: [{ id: LA, user_id: A, url: REEL, status: "pending", error: null, raw_content: null }] }, { "token-a": A });

/** speech/screen: what OpenAI and Gemini answer (a Response for an error). The model files ingredients only when the
 * text it was given holds them. */
function mockFetch(speech: string | Response, screen: string) {
  const urls: string[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    if (url.startsWith("https://api.apify.com/")) return Response.json([{ caption: CAPTION, videoUrl: VIDEO, videoDuration: 40 }]);
    if (url.startsWith("https://scontent-lax3-1.cdninstagram.com/")) return new Response(new Uint8Array(1000), { headers: { "content-length": "1000" } });
    if (url === "https://api.openai.com/v1/audio/transcriptions") return typeof speech === "string" ? new Response(speech) : speech.clone();
    if (url.startsWith("https://generativelanguage.googleapis.com/")) {
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ speech: "", on_screen_text: screen }) }] } }] });
    }
    if (url === "https://api.anthropic.com/v1/messages") {
      const user = JSON.parse(String(init?.body)).messages[0].content as string;
      const item = { name: "Garlic butter noodles", description: "", ...(/8 oz noodles/.test(user) ? { ingredients: ["8 oz noodles", "4 cloves garlic", "3 tbsp butter"] } : {}) };
      return Response.json({ content: [{ type: "text", text: JSON.stringify({ kind: "recipes", category: "Recipes", list_scope: null, tags: [], items: [item] }) }] });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fn, urls };
}

const ENV: Record<string, string> = { ANTHROPIC_API_KEY: "k", WEB_SEARCH_ENABLED: "false", APIFY_TOKEN: "t", OPENAI_API_KEY: "o", GEMINI_API_KEY: "g" };
const call = (db: FakeDb, fetchFn: typeof fetch) =>
  handle(new Request("http://local/process-link", { method: "POST", headers: { authorization: "Bearer token-a" }, body: JSON.stringify({ link_id: LA }) }), {
    db: db as never, env: (k) => ENV[k], fetchFn,
  });
const RECIPE = "8 oz noodles, 4 cloves garlic, 3 tbsp butter";
const gemini = (urls: string[]) => urls.some((u) => u.startsWith("https://generativelanguage.googleapis.com/"));

// OpenAI rejects the audio ("Audio file might be corrupted or unsupported", seen 17 Dec): the video model still runs,
// and the on-screen recipe files a card. Before, the run stopped at the failed transcript and ended "needs more".
{
  const db = world();
  const f = mockFetch(new Response('{"error":{"message":"Audio file might be corrupted or unsupported"}}', { status: 400 }), RECIPE);
  const r = await call(db, f.fn);
  assert.equal((await r.json()).status, "done");
  assert.ok(gemini(f.urls), "video model tried after the transcript failed");
  assert.equal(f.urls.filter((u) => u.startsWith("https://scontent")).length, 1, "one download for both");
}

// The transcript is empty (music only): same, the on-screen text is read.
{
  const db = world();
  const f = mockFetch("", RECIPE);
  assert.equal((await (await call(db, f.fn)).json()).status, "done");
  assert.ok(gemini(f.urls));
}

// The transcript has the recipe: no video model call.
{
  const db = world();
  const f = mockFetch(`Today: ${RECIPE}.`, "");
  assert.equal((await (await call(db, f.fn)).json()).status, "done");
  assert.ok(!gemini(f.urls));
}

// Nothing anywhere: each stage once, then "needs more" (recipe_incomplete), not a done card without a recipe.
{
  const db = world();
  const f = mockFetch(new Response("bad", { status: 400 }), "");
  const r = await call(db, f.fn);
  assert.deepEqual(await r.json(), { status: "needs_capture", reason: "recipe_incomplete" });
  assert.equal(f.urls.filter((u) => u === "https://api.openai.com/v1/audio/transcriptions").length, 1);
  assert.equal(f.urls.filter((u) => u.startsWith("https://generativelanguage.googleapis.com/")).length, 1);
  assert.equal((db.tables.links[0] as Row).error, "needs_capture");
}

// Grounding: one unbacked ingredient no longer drops the whole list; steps stay all-or-nothing; filler words and
// fancy-font captions don't count against a line.
{
  const c = { platform: "instagram", url: REEL, caption: "𝙂𝙖𝙧𝙡𝙞𝙘 𝙉𝙤𝙤𝙙𝙡𝙚𝙨\n8 oz noodles\n1/2 cup ap flour\n3 tbsp butter\n1. Boil your noodles\n2. Melt butter, toss" } as never;
  const mk = (ingredients: string[], steps?: string[]) => ({ kind: "recipes" as const, category: "Recipes", list_scope: null, tags: [], items: [{ name: "Garlic Noodles", description: "", ingredients, ...(steps ? { steps } : {}) }] });
  const lines = { ingredients: 0, steps: 0 };
  const it = ground(mk(["8 oz noodles", "1/2 cup all-purpose flour", "3 tbsp butter"], ["Boil the noodles.", "Melt the butter and toss."]), c, [], [], lines).items[0];
  assert.equal(it.name, "Garlic Noodles", "fancy-font name grounds");
  assert.deepEqual(it.ingredients, ["8 oz noodles", "3 tbsp butter"]);
  assert.deepEqual(it.steps, ["Boil the noodles.", "Melt the butter and toss."]);
  assert.deepEqual(lines, { ingredients: 1, steps: 0 });
  const gap = ground(mk(["8 oz noodles"], ["Boil the noodles.", "Add the shrimp."]), c, []).items[0];
  assert.equal(gap.steps, undefined, "a step not in the post drops the steps");
  assert.equal(ground(mk(["1 cup saffron", "2 limes"]), c, []).items[0].ingredients, undefined);
}
console.log("ok");
