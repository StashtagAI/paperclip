# Product

<!-- impeccable:product-schema 1 -->

The product brief for design work (HAN-244). Design tools and agents read this before changing UI. Visual rules live in
`DESIGN.md`; the accessibility rules below and in `AGENTS.md` override anything either file or a tool suggests.

## Platform

adaptive

## Users

One beta user today: the board, mostly on an iPhone, sometimes in a phone browser. They save Instagram reels and TikToks
about places to eat, trips, recipes, things to do, products and shows, and want to find them again when they are
standing on a street, planning a trip or cooking. Later users have the same job: "I saw it on social, now I can't find it."

## Product Purpose

Paste or share an Instagram or TikTok link, and StashtagAI pulls out what the post mentions and files it into lists. A
"restaurants to try in Denver" reel becomes **Eats › Restaurants › Denver** with five places on a map. Success means
the right items end up in the right list without the user typing, and they can find and act on them later (open in
Maps, cook from the recipe, buy, tick off).

## Positioning

The app files the post's contents, not the post. Each restaurant, place, recipe or product becomes its own item, with
an address, a map pin, ingredients or a buy link, sorted by kind, category and scope (for example a city).

## Operating Context

- Saving happens from the iOS/Android share sheet or by pasting a link on the Stash a link sheet. Processing takes
  seconds to a minute and the card screen shows live progress.
- Looking things up happens on the move: one hand, outdoors, often in a hurry. Eats and Travel lists open on a map and
  hand off to Apple/Google Maps.
- The web build is the same app (Expo Router web), used from phone browsers and shared-list links (`/s/[token]`).

## Capabilities and Constraints

- Expo SDK 58, React Native, Expo Router, TypeScript; Supabase backend. iOS first, then Android, then web.
- Kinds: Eats, Travel, Recipes, Do, Shop, Watch & read (labels in `src/lib/types.ts`). Hierarchy: Kind › Category ›
  List › Item.
- Free and Premium plans (`docs/premium.md`); in-app purchase through RevenueCat.
- Sharing lists, shopping lists, Buy buttons, favorites, done checks, manual edits, Google My Maps export (Premium).
- Native UI changes ship by OTA update (`eas update`) unless they add native code.
- Extraction quality and the item schema belong to the Extraction Engineer; UI consumes that schema as is.

## Brand Commitments

- Name: StashtagAI (app shows "Stashtag"). Mark: the "Pin" (a map pin with a # inside), from `src/constants/brand.ts`.
- Colours from the board's brief (HAN-9), one per kind; see `DESIGN.md`.
- Voice: short, plain, friendly. Sentence case. No jargon, no exclamation-heavy hype.

## Evidence on Hand

- Screens: `docs/design/home-light.png`, `home-dark.png`, `home-empty-light.png`, `home-empty-dark.png`.
- Store art: `docs/store/`. Landing site: `landing/`.
- No user research, testimonials or metrics beyond the single beta user. Do not invent them.

## Product Principles

1. Zero typing to save. Sharing a link is the whole job; anything after that is optional.
2. Items, not posts. Every screen should help the user act on a place, recipe or product.
3. Find it in two taps from Home.
4. Honest status. Show what is happening while a link processes, and say plainly when it fails and what to do next.
5. Works for everyone. Assistive features are a requirement, not a polish pass.

## Accessibility & Inclusion

Binding, and no design suggestion may override it (see `AGENTS.md` › Accessibility for the full definition of done):

- WCAG 2.2 AA plus Apple's HIG and Google's Material accessibility guidance.
- Every control has a spoken name, role and state; icon-only buttons have an `accessibilityLabel`.
- Text scales with Dynamic Type / font scale, and every layout works at the largest size.
- Contrast ≥ 4.5:1 for text, ≥ 3:1 for large text, icons and input outlines, in light, dark and Increase Contrast.
  Every new colour pair is added to `src/constants/__tests__/theme.test.ts`. Colour never carries meaning alone.
- Touch targets ≥ 44 pt (iOS) / 48 dp (Android).
- Loading, done and error states are announced (`AccessibilityInfo.announceForAccessibility` on iOS).
- Focus is managed for modals, sheets and navigation; keyboard works on web.
- All motion respects Reduce Motion.
- Informative images have alt text; decorative ones are hidden from screen readers.
- Each UI change is checked with VoiceOver or TalkBack before handoff.
