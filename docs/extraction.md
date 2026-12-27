# Extraction pipeline (HAN-6, scope per HAN-11 approach 1A)

**Status:** the captured-text path works end to end on *synthetic fixture text* with a mocked model (`test.ts`). It has not been run against the live Claude API, a live database, or real Instagram/TikTok posts. **No accuracy or success rates are reported; none have been measured.**

## Decision: no server-side fetching of Instagram/TikTok
Instagram's oEmbed terms bar extracting/storing content, and scrapers are against both platforms' ToS. The server therefore never fetches the post. The phone captures text (OCR, transcript, pasted caption) and sends it.

## Request contract (agreed on HAN-7; client side in `docs/capture.md`)
`POST process-link {link_id, captured: {caption?, transcript?, ocr?}}`, called by the app with the user's session; the caller must own the link (else 404), and a link already `processing` returns 409. Each field is a string, clipped to 20k chars; at least one is required (`no_captured_text` otherwise). The source URL is read from `links.url` and re-validated with the app's host and path rules (`url.ts` -> `supabase/functions/_shared/link-filter.ts`); a profile or any other non-post path fails with `url_not_allowed`. Only the normalised URL (no query or fragment) is used after that; it is never fetched here.

## Flow
`links.id` -> allowlist check -> status `processing` -> linked-site reader -> Claude extraction -> schema validation -> grounding -> optional lookup -> upsert category/list/items -> `links.status = done|failed`.

## Linked-site reader (`linked.ts`)
Finds up to 3 URLs in the captured text and reads schema.org JSON-LD (`Recipe`, `Restaurant`, `CafeOrCoffeeShop`, `BarOrPub`, `Bakery`, `FoodEstablishment`, `Place`, `LocalBusiness`, `TouristAttraction`, `Park`, `Museum`). Guards: https only, no IP literals / localhost / internal names / non-443 ports, Instagram/TikTok/Facebook hosts never fetched, redirects followed manually (3 max) with the check repeated per hop, 5 s timeout, 1 MB cap, HTML only. **Residual risk:** DNS names that resolve to private IPs are not blocked, because Edge Functions give no pre-connect hook. Network egress controls would close this.

## Extraction and grounding (`extract.ts`)
Captured text and linked data go to Claude inside `<post>` / `<linked_site>` tags, marked untrusted. Output must pass `validateExtraction`, then `ground()`:
- An item survives only if its name appears in the captured text or matches a linked-site entity. "Appears" also covers an @handle without spaces, and a multi-word name whose words (minus by/from/of/the, trailing plural s) all occur within a short span in any order ("Bijou Zaffron from Ormonde Jayne").
- The model's lat/lng are always discarded. Coordinates come only from linked-site data or a lookup provider.
- Address is kept only if it appears in the captured text, or comes from linked-site data.
- Recipe ingredients/steps come from the linked page, or from the model only if every line appears in the captured text.
- Each field records its source: `capture`, `linked_site`, `places_lookup` or `search`.

Output shape: `{kind: eats|travel|recipes|shop|watch|do, category, list_scope|null, tags[], items:[{name, description, address?, lat?, lng?, ingredients?, steps?, sources}]}`. Zero items -> `failed: no_items_found`.

## Place lookups (`lookup.ts`)
`LookupProvider` has `findPlace(name, hint)` and optional `geocode(address)`. `lookupFromEnv` returns the Google provider when the Edge Function secret **`GOOGLE_PLACES_API_KEY`** is set (`Deno.env.get`), otherwise the no-op `stubLookup`. The pipeline then runs as before, with no address or map pin on the cards. The key is never committed, logged, or sent to the client.
- **Named place without an address:** Places API (New) `places:searchText` over HTTPS, `pageSize: 1`, query `"<name> <list_scope>"`. The key is sent in `X-Goog-Api-Key` and the field mask is `places.id,places.displayName,places.formattedAddress,places.location,places.googleMapsUri`. Result accepted only if the returned display name matches the queried name (`namesMatch`); otherwise the fields stay empty.
- **Address already in the text or linked data:** the Geocoding API fills lat/lng only if exactly one result is returned. The stated address is never replaced.
- **One lookup per card:** an item gets either a Text Search or a Geocoding call, never both. **Cache:** hits are stored in `place_lookups` (migration `20261108190000_place_lookups.sql`, keyed by normalized name + list scope, with the place id), so re-running a link does not call Google again. Misses are not cached.
- **Website is not requested.** `websiteUri` is in a higher-priced Places SKU than the current mask, so it stays out unless the board accepts the cost.
- Recipes are never looked up. Fields filled this way carry `source: places_lookup`.
- Web search (`source: search`) is approved (board, Nov 8) and implemented in `search.ts` with Claude's server-side `web_search_20260209` tool on the existing `ANTHROPIC_API_KEY`.
  - Runs only for gaps: recipes missing ingredients or steps, and places still without an address after the Places lookup. One request per card with `max_uses: 3`; no retries, and a `pause_turn` is treated as a miss.
  - Search results are untrusted. A filled field is accepted only if the model returns a `source_url` that the search tool actually returned; it is stored in `item_source_urls` in `links.raw_content`.
  - Hits are cached in `search_lookups` (migration `20261108200000`, not applied to the live DB). Cache errors never fail a card.
  - Kill switch: Edge Function secret `WEB_SEARCH_ENABLED=false` (also `0`, `off`, `no`) turns it off without a deploy. Default is on when `ANTHROPIC_API_KEY` is set.
  - Cost logging: one line per link, `web_search count=N cards=K/M` (counts only, no content).
- Cost and hit rate are unmeasured: the provider is tested with a mocked `fetch` only, not the live Google API.

## Storage
`items` has no column for recipe details or per-field sources. Until Fullstack adds them (suggest `items.details jsonb`, `items.field_sources jsonb`), they are written to `links.raw_content` as `recipe_details` and `item_sources`, keyed by item name. Only `name, description, address, lat, lng` go to `items`.

## Open items
- Real fixtures: need captured text from real public posts (incl. iOS-shared) with expected output, to measure accuracy.
- Live test with the Anthropic key and a deployed function.

Run tests: `node --experimental-strip-types supabase/functions/process-link/test.ts`

## Logging, feedback and timeout (HAN-6)

- `process_events`: one row per stage (`captured`, `linked_sites`, `extract`, `places`, `search`, `final`) with `ok`, `ms` and a small `detail` json. Detail holds counts, lengths and item names only (including names dropped by grounding and the model output length). Never secrets or full captions. Users can read their own rows; the app may insert `source='client'` rows for diagnostics.
- `link_feedback`: one row per (link, user). `rating` up/down, `reason` (wrong_category | wrong_items | missed_items, only with down), optional `note`. A trigger fills `snapshot` with the extracted items so feedback matches the output.
- `sweep_stuck_links()` runs every minute via pg_cron: links `processing` for more than 5 minutes become `failed` with `error='timeout'` and a `sweep` event. `pending` links are left alone: they are waiting for the user to capture text (HAN-7).

## Accuracy benchmark (HAN-47)

`fixtures/benchmark/posts.json` holds the 9 real captions from `han6-batch1.json` (copied verbatim; a test fails if they drift) with hand-written expectations: which items must come back, regex checks on `kind`, `category`, `list_scope`, the stated reason, the stated address, and ingredient counts. Posts that name nothing (news, comment bait, unnamed products) expect **no items**. Add a post by appending a real capture plus its expectation; label from the post's own text only.

- **Every PR (offline, free):** `benchmark.test.ts` runs in `ci.yml`. It checks the scorer against known-good and known-bad answers and that fixtures still equal the real captions. It says nothing about model accuracy.
- **Live (`extraction-benchmark.yml`):** `benchmark-run.ts` calls the real `processCaptured` (extract + grounding; place lookup and web search stubbed) 3 times and gates the *worst* run against `fixtures/benchmark/thresholds.json`. Runs on PRs touching `process-link/` or the fixtures, weekly, and on demand. Needs the `ANTHROPIC_API_KEY` repo secret. Prints per-post failures, token counts, and (with `PRICE_IN_PER_MTOK`/`PRICE_OUT_PER_MTOK`) dollars; the full JSON is uploaded as an artifact.
- **Metrics:** item recall, empty-post correctness, forbidden items (itinerary lines like "helicopter transfer", giveaway rules), capture-sourced addresses not in the text (must be 0), category / scope / reason pass rates.
- **Not covered yet:** geocoding and web-search accuracy (needs Google/search budget), linked-recipe pages, transcript/OCR inputs (no real captured samples), TikTok. Thresholds are initial guesses until the first live numbers exist.

## Source-link cache (HAN-129)

`source_extractions` (migration `20261124000000`) keeps one extraction per public post, keyed by `sourceKey()` (Instagram shortcode or TikTok video id, so `?igsh=` tracking and `/p/` vs `/reel/` spellings share an entry). A later user who stashes the same link gets the stored extraction filed into their own lists with no Apify, model, Places or search spend, and skips the per-user quota (a $0 `cost` event is still written).
- **Written only** when the server fetched the text itself (`fetching` path, incl. video transcript/OCR). Text the user pasted or OCR'd on the phone is never stored, so one user cannot plant content for another.
- **Stored:** the extraction plus the public `raw_content` fields (caption, transcript, OCR, linked sites, item sources, recipe details). **Not stored:** user, link, list or category ids. Account deletion has nothing to remove.
- **Expiry:** 30 days, checked on read. Unsorted / `needs_capture` / failed runs are never cached.
- **Measuring:** `process_events` stage `source_cache`, `detail.hit`. Hit rate = hits / rows.
- Short links (`vm.tiktok.com/...`) are not resolved and only match themselves.

## HAN-17 accuracy work (status)
- **Production baseline (`process_events`, 9 Nov–24 Dec 2026, 132 links, 3 users; #126 is in deployed v70):** 189 final rows: 133 done, 53 needs_capture (42 no_items, 6 image_post, 3 apify_400, 1 empty_caption, 1 not_available), 2 monthly_limit, 1 bad_output. Places: 106 of 290 place items got an address and coordinates. Feedback: 9 up, 6 down (all `wrong_items`, 5 of them on 18 Nov). Cost per process-link run (180 cost rows): mean $0.063, median $0.011, p90 $0.148, max $1.34, total $11.38; 27 runs used web search (115 searches), 8 runs cost over $0.25, all from many Places calls or searches. `place-details` added 24 calls, $5.16 ($0.525 per 15 items). The 9-post fixture baseline has still not been run: the agent shell has no `ANTHROPIC_API_KEY`.
- **Grounding dropped real items:** 66 names were dropped in 31 runs, mostly because the model reorders or tidies a name ("Ormonde Jayne Bijou Zaffron" for "Bijou Zaffron from Ormonde Jayne", "Quesabirria Tacos" for "Quesabirria Taco Recipe"). Whole fragrance lists and one recipe (5 runs) came out empty. The nearby-words check recovers 36 of the 66 on replay (`ground()` on the stored capture, 28 of 31 runs reproduce the logged result). I checked every recovered name against its matched text: all are named in the post. One is loosely named ("Beaver Dam Wash hot spring"). Still dropped, correctly: names absent from the text (e.g. 4 of 6 in a fragrance OCR post). Still dropped, wrongly: speech-to-text misspellings ("Amarud" for Amouroud).
- **Recipe page (pumpkin truffles):** the linked page parses fine (JSON-LD Recipe, 9 ingredients, 6 steps, fetched from outside Supabase). The failure was in grounding: the linked entity was matched by exact name ("Healthy Pumpkin Truffles (dairy-free)" != "Pumpkin truffles"). Recipes now match a single Recipe whose title contains every word of the item name; ambiguous matches are ignored. JSON-LD text is HTML-entity decoded. Not verified from inside the deployed function (a Cloudflare block of Supabase egress is still possible).
- **St. Moritz:** no production run has captured a St. Moritz post yet (checked 26 Dec), so the dropped names are still unseen. Likely cause: grounding of @handle venues named with extra words ("Carlton Hotel St. Moritz" vs `@carltonstmoritz`); generic words (hotel, restaurant, cafe, bar, grill, the, and) are now ignored for the handle comparison. Unconfirmed until a live run.
- **Search addresses:** an address from search is kept only if it has a digit and the source page's URL or title names the place; contact/about/region pages count only if the place name is in the host.
- **Live RLS test (rolled back):** `link_feedback` and `process_events` policies and the snapshot trigger behave as designed (other-user/other-link inserts blocked, client snapshot overwritten, `up`+reason rejected, client may insert only `source='client'` events for own links, `sweep_stuck_links` not callable by users).
