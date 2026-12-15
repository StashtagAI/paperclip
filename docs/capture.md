# Share, capture and review (HAN-7, approach 1A from HAN-11; link-first since HAN-18)

> **Since HAN-18 (2026-11-09) the link comes first.** On **Stash it**, `process-link` reads the post's caption
> server-side. The capture screen below is now the fallback. See [Link-first capture](#link-first-capture-han-18).

**Status:** typecheck, lint, unit tests and the web export pass. `expo prebuild` generates the iOS share extension and
the Android intent filter. **Nothing native has been compiled or run yet**: there is no Xcode or Android SDK on the build
machine. The Swift/Kotlin in `modules/media-extract`, OCR speed and whisper speed/accuracy all need a development build
on a real phone. No speed or accuracy numbers have been measured.

## Flow

1. **Share sheet:** Instagram/TikTok › Share › Stashtag. The iOS share extension (expo-share-intent) only passes the
   link to the app and opens it. No OCR runs in the extension, because iOS limits extension memory. Android receives a
   `text/*` SEND intent.
   `src/app/+native-intent.ts` → `/share` → `checkLink` → `/stash?url=…` saves the `links` row (`pending`).
2. **Capture** (`/capture/[linkId]`): **Add screenshots**, **Add screen recording**, **Paste caption**. Each source
   shows as an editable text block with its source and timings.
3. **Build card:** the app calls `process-link` directly with the signed-in user's session:
   `POST {link_id, captured: {caption?, transcript?, ocr?}}`. Only text is sent; screenshots and recordings stay on the
   phone.
4. **Review** (`/card/[linkId]`): live status (Realtime on the `links` row), then each item with the source of every
   field (`from the post`, `from a linked site`, `from Google Places`, `from web search`, with the site's host). Wrong
   items can be removed, and there is a thumbs up/down (`link_feedback`).

Web gets **Paste caption** and **Upload screenshots** only. Screenshots are read in the browser with tesseract.js.

## Link-first capture (HAN-18)

The board reversed approach 1A on 2026-11-09 ("I want the smoothest experience for users") and accepted the Instagram
terms-of-service risk.

1. **Stash it** (paste or share sheet) saves the link, calls `process-link` with only `{link_id}` (no `captured`), and
   opens the card screen with `sent=read`.
2. `process-link` claims the link (`processing`, `raw_content.reading = true`; the card shows **Reading the post…**) and
   runs `fetch-caption.ts`, with a 30 s budget:
   - **TikTok:** resolves `vm.tiktok.com` and `tiktok.com/t/…` short links (redirects are followed only on allowlisted hosts), then calls the
     public oEmbed endpoint (`https://www.tiktok.com/oembed?url=…`, no key) and uses `title` as the caption. **As of
     2026-11-09 oEmbed returned no `title` for every video we tried**, so with `APIFY_TOKEN` set it falls back to the
     Apify actor `clockworks~tiktok-scraper` (input `postURLs`, caption in `text`, downloads off).
   - **Instagram:** Apify actor `apify~instagram-scraper`, input
     `{directUrls:[url], resultsType:"posts", resultsLimit:1}`, caption in `caption`. Private, deleted and
     login-walled posts come back as an item with `error`.
   - Apify is called with `POST /v2/acts/<actor>/run-sync-get-dataset-items?timeout=27&maxItems=1&maxTotalChargeUsd=<cap>`,
     with the token in the `Authorization` header. Billing is capped at one result. `<cap>` is $0.05 for Instagram
     and $0.50 for TikTok: each actor sets a minimum spend cap (`minimalMaxTotalChargeUsd`) and answers 400 below it.
3. If a caption comes back, it goes into the same `captured.caption` field the capture screen uses (the payload agreed
   with Extraction in HAN-6). Extraction runs as usual, and `raw_content` gets `caption_source: "fetched"` and
   `fetch: {via, ms, cost_usd}`. The review screen labels those fields **from the caption (fetched)**.
4. If anything fails (kill switch, no token, private post, empty caption, timeout, actor error), or the fetched caption
   names no items, the link goes back to `pending` with `error = "needs_capture"`. `raw_content` keeps
   `fetch.reason` and any caption. The card screen then opens **Add what the post says**, which shows the reason and
   pre-fills the fetched caption as a **Caption (fetched)** block. The link is never marked `failed` for a fetch problem.

**Kill switches** (Supabase Edge Function secrets; unset means on):

| Secret | Effect |
| --- | --- |
| `LINK_FETCH_ENABLED=false` | No fetching at all: every link goes straight to the capture screen. |
| `LINK_FETCH_INSTAGRAM=false` / `LINK_FETCH_TIKTOK=false` / `LINK_FETCH_PINTEREST=false` | Turns one platform off. The Pinterest switch also stops the source-page read. |
| `APIFY_TOKEN` (or `Scrapely_API_Key`, the name the board used) | The Apify API token. Required for Instagram, and for TikTok when oEmbed has no caption. Without it, both fall back to capture. `APIFY_TOKEN` wins if both are set. |

`bunx supabase secrets set LINK_FETCH_ENABLED=false` (or the dashboard: Edge Functions › Secrets) takes effect on the
next call, with no redeploy.

**Pinterest (HAN-165).** `pinterest.com` (and country subdomains such as `uk.pinterest.com`, country domains such as
`pinterest.co.uk`) pin paths and `pin.it` short links are accepted; boards, profiles and search are not. Pins are
normalised to `https://<host>/pin/<id>/` so one pin dedupes however it was shared. `fetch_caption` (via `pinterest_page`, $0, no Apify):

1. `pin.it/x` → `api.pinterest.com/url_shortener/x/redirect/` → the pin; any other landing is refused (`not_a_post`).
2. GET the pin page (plain fetch, no login). `og:title` and `og:description` are the **pin description**; the text after
   Pinterest's ` | ` (search keywords) is dropped. `og:see_also` is the outbound link. The og tags sit about 1.3 MB into a
   1.4 MB page, so the page is read up to a 3 MB cap, stopping after the last tag.
3. The outbound link is read **once** with the linked-site guards (https, no IP literals or internal names, DNS must be
   public on every hop, 3 redirects, 1 MB, 8 s). Schema.org data (`Recipe`, `Article`, places) is passed to extraction as
   `<linked_site>`; with no data, or only an `Article`, the page's headings, paragraphs and list items (12,000 characters) go in as the **source
   page**. Extraction sees them tagged `pin description:` and `source page:`; `raw_content` keeps `caption` and `source`.
4. A failed or blocked source page does not fail the pin: the pin description alone is extracted, and a description
   that names nothing (a generic title) goes to **Add what the post says**. `process_events` `fetch_caption` detail adds
   `source_url`, `source_chars`, `source_linked`, `source_ms`.

No Apify fallback is wired up: direct fetch returned 200 for every pin tried (see HAN-165). If Pinterest starts blocking it,
add an Apify pin actor (confirm the current price and input schema first; HAN-164 lists `epctex/pinterest-scraper` and
`cirkit/pinterest-pins-scraper`).

**Cost and time per fetch** are written to `process_events` (stage `fetch_caption`: `ms`, `ok`, `detail.via`,
`detail.cost_usd`, `detail.reason`, `detail.tried`) and to the function log, and on success also to
`links.raw_content.fetch`. `cost_usd` is an estimate: results returned × the actor's list price per result on the
free plan (Instagram $2.70 / 1,000, TikTok $3.70 / 1,000, checked against the Apify API 2026-11-10). It is not Apify's
invoice. TikTok via oEmbed costs $0.

**Usage limits (HAN-37).** After claiming a link and before any paid call, `process-link` asks
`claim_process_quota()` (migration `20261113180000`) whether the run may go ahead. If not, the link is marked
`failed`, the function answers 429, and the card screen says why and when to try again.

| Secret | Default | Effect |
| --- | --- | --- |
| `PROCESS_LINKS_PER_HOUR` | 20 | Runs per user per rolling hour. Over it: error `rate_limited`. Refused attempts don't count. |
| `PROCESS_USER_DAILY_USD` | 3 | Estimated spend per user per UTC day. Over it: error `daily_limit`. |
| `PROCESS_GLOBAL_DAILY_USD` | 10 | Estimated spend for all users per UTC day. Over it: error `daily_limit` for everyone. |
| `PROCESS_RUN_MAX_USD` | 1 | Spend for one run. Past it, further paid calls are refused: web search and Places skip the remaining cards, and if extraction itself is refused the link fails with `run_budget`. |
| `ALERT_WEBHOOK_URL` | unset | Slack-style incoming webhook that receives alerts as `{"text": …}`. Alerts always go to the function log as `ALERT`. |

Spend is metered per run (`process-link/quota.ts`): Anthropic tokens and web searches from each response's `usage`
(Sonnet 5.5 at $2 / $10 per MTok, $10 / 1,000 searches), Places Text Search at $32 / 1,000, Geocoding at $5 / 1,000,
and fetch-caption's Apify estimate. Each run writes one `process_events` row with stage `cost` (`detail.usd` plus call
counts); every quota check writes stage `quota`. **Alerts** (stage `alert`, `detail.kind`): `rate_limited` or
`daily_limit` the first time a user hits it in an hour, and `global_spend_80` once a day when everyone's spend passes
80% of the global cap. If the quota check itself fails, the link fails with `quota_unavailable` (no spend without a check).

Today's spend: `select user_id, sum((detail->>'usd')::numeric) from process_events where stage = 'cost' and
created_at >= date_trunc('day', now(), 'UTC') group by 1;`

```sql
select created_at, ok, ms, detail->>'via' via, detail->>'reason' reason, (detail->>'cost_usd')::numeric cost
from process_events where stage = 'fetch_caption' order by created_at desc limit 50;
```

Video fallback (HAN-88, built, **unmeasured**): when the fetched caption is empty or names no items, `video.ts` downloads
the reel (Instagram CDN hosts only, <= 180 s, <= 50 MB; transcription takes <= 25 MB, Gemini sends > 14 MB through the Files API), transcribes the audio (stage A, OpenAI transcription), and only
if that yields no items sends the same bytes to Gemini (stage B, also reads on-screen text). The result fills
`captured.transcript` / `captured.ocr`, so it is kept in `raw_content` for captions/alt text. Secrets: `OPENAI_API_KEY`,
`GEMINI_API_KEY` (optional models `TRANSCRIBE_MODEL`, `GEMINI_MODEL`, default `gemini-3.5-flash-lite`; optional home PC `LOCAL_VIDEO_URL`, `LOCAL_VIDEO_TOKEN`, `LINK_FETCH_VIDEO_LOCAL=true`, see tools/local-video/README.md). Kill switch: `LINK_FETCH_VIDEO=false`. Per-video cap
$0.10. Prices in `VIDEO_PRICES` are list-price guesses; `process_events` stages `video_transcribe` / `video_vision` record
HAN-223: a Gemini 404 is logged as `CONFIG ERROR` (reason `vision_404_config`; a stale `GEMINI_MODEL` secret falls back to the default); any 4xx body is kept in the `process_events` `detail`.
cost and outcome so real numbers can be read after the first runs. Apify's `videoUrl` / `videoDuration` field names are
assumed from the actor docs and must be confirmed on a real run.

## Decision: trigger = direct call from the client (deliverable 1)

The captured text exists only on the phone, so a DB webhook or trigger on `links` insert would have nothing to send.
The client inserts the link, collects the text, then calls the function itself. Consequences:

- `process-link` checks that the caller's JWT belongs to the link owner (`verify_jwt` alone accepts the anon key), and
  claims the link atomically (`status <> 'processing'`), so a double tap returns 409 instead of starting a second run.
- If the app dies between insert and call, the link stays `pending`. Home shows it as "Add what the post says", and
  tapping it reopens capture. Links stuck in `processing` are failed after 5 minutes by `sweep_stuck_links()` (HAN-6).
- Re-sharing a saved post reopens capture for the existing link. Building the card again re-runs extraction and merges.

## Merging into existing lists (deliverable 2)

In `supabase/functions/process-link/merge.ts`, category, list and item names match case- and whitespace-insensitively.
A second Denver restaurants post goes into the existing Restaurants › Denver list. Items already there are left as they
were (not duplicated, not overwritten), and their names are stored in `raw_content.already_listed`, which the review
screen shows. List tags are unioned.

## Package choices (checked against npm and docs on Nov 8, 2026, Expo SDK 58)

| Need | Package | Why / notes |
| --- | --- | --- |
| Share sheet | `expo-share-intent` 9.x | README lists 9.0+ for SDK 58. Config plugin adds the iOS share extension (`ai.stashtag.app.share-extension`, app group `group.ai.stashtag.app`) and Android `SEND text/*`. No patch-package step since v6. |
| OCR | `expo-text-extractor` 2.x | Apple Vision on iOS; on Android `play-services-mlkit-text-recognition` 19.0.1 (ML Kit Text Recognition v2, Latin). `extractTextFromImage(uri) → string[]`. |
| Pick media | `expo-image-picker` ~58 | System picker lists newest first; `orderedSelection` numbers the picks. Only the photo-library permission is requested. |
| Paste | `expo-clipboard` ~58 | |
| Frames + audio from recordings | local module `modules/media-extract` | `expo-video-thumbnails` is deprecated ("not receiving patches"), and `expo-video` thumbnails are image refs without a file URI, so OCR can't read them. Nothing in the SDK exports an audio track. The module uses AVAssetImageGenerator/AVAssetReader on iOS and MediaMetadataRetriever/MediaExtractor+MediaCodec on Android. It writes 1 fps JPEG frames (max 90, 1600 px) and a 16 kHz mono 16-bit WAV (max 10 min). |
| Speech to text | `whisper.rn` 0.7 | whisper.cpp on device; needs 16 kHz 16-bit PCM WAV (hence the module above). Model `ggml-base.en-q5_1.bin` (57 MB), downloaded on first use from Hugging Face, pinned to commit `5359861c`, size-checked. Imported as `whisper.rn/index` because its `exports` map has no root entry. `expo-speech-recognition` (iOS Speech / Android) is the fallback if whisper is too slow. It needs the same WAV conversion. |
| Model download | `expo-file-system` ~58 | `File.createDownloadTask` with progress. |
| Web OCR | `tesseract.js` 7 | Lazy-loaded; downloads its wasm core and English data from its CDN on first use. |

## Open / to measure on a real phone (HAN-8)

- OCR time per screenshot, frames per recording, whisper time for a 30–60 s reel, and transcript accuracy on a spoken
  recipe. The app shows these timings on each capture block, so they can be read off the screen.
- The review happens after `process-link` has saved the items. The user can remove wrong items, but there is no
  "discard everything" or field editing yet. A true pre-save review needs a dry-run mode in `process-link`.
