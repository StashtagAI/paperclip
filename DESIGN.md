---
name: StashtagAI
description: Social links filed into lists of places, recipes and things to buy.
colors:
  cobalt: "#1F6FEB"
  link-cobalt: "#1A64D6"
  mint: "#19C48D"
  aqua: "#3DD9D6"
  indigo: "#5A5CF0"
  coral: "#FF8A5B"
  berry: "#C2367A"
  ink: "#0B1B2B"
  slate: "#52627A"
  mist: "#F4F9FF"
  white: "#FFFFFF"
  selected-light: "#E4EEFB"
  border-light: "#D5E3F5"
  input-border-light: "#69788F"
  danger-light: "#C9252B"
  success-light: "#0A7A55"
  night: "#0A1420"
  surface: "#122233"
  cloud: "#EAF3FF"
  slate-dark: "#93A6BF"
  cobalt-dark: "#4C9BFF"
  selected-dark: "#1B3048"
  border-dark: "#1F3550"
  input-border-dark: "#6A84A3"
  danger-dark: "#FF6B6B"
typography:
  title:
    fontFamily: "system-ui (SF Pro) / Roboto / Spline Sans, Inter (web)"
    fontSize: "48px"
    fontWeight: 600
    lineHeight: "52px"
  heading:
    fontFamily: "system-ui (SF Pro) / Roboto / Spline Sans, Inter (web)"
    fontSize: "36px"
    fontWeight: 800
    lineHeight: "42px"
    letterSpacing: "-0.8px"
  section-title:
    fontFamily: "system-ui (SF Pro) / Roboto / Spline Sans, Inter (web)"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: "28px"
    letterSpacing: "-0.3px"
  default-bold:
    fontFamily: "system-ui (SF Pro) / Roboto / Spline Sans, Inter (web)"
    fontSize: "17px"
    fontWeight: 700
    lineHeight: "22px"
  default:
    fontFamily: "system-ui (SF Pro) / Roboto / Spline Sans, Inter (web)"
    fontSize: "16px"
    fontWeight: 500
    lineHeight: "24px"
  small:
    fontFamily: "system-ui (SF Pro) / Roboto / Spline Sans, Inter (web)"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: "20px"
  code:
    fontFamily: "ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 500
rounded:
  thumb: "12px"
  button: "16px"
  row: "18px"
  tile: "22px"
  chip: "999px"
spacing:
  half: "2px"
  one: "4px"
  two: "8px"
  three: "16px"
  four: "24px"
  five: "32px"
  six: "64px"
components:
  button-primary:
    backgroundColor: "{colors.cobalt}"
    textColor: "{colors.white}"
    rounded: "{rounded.button}"
    height: "48px"
  button-primary-large:
    backgroundColor: "{colors.cobalt}"
    textColor: "{colors.white}"
    rounded: "{rounded.row}"
    height: "58px"
  button-secondary:
    backgroundColor: "{colors.selected-light}"
    textColor: "{colors.ink}"
    rounded: "{rounded.button}"
    height: "48px"
  kind-tile:
    rounded: "{rounded.tile}"
    padding: "16px"
    height: "132px"
  stash-row:
    backgroundColor: "{colors.white}"
    rounded: "{rounded.row}"
    padding: "10px"
  text-field:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.row}"
    height: "52px"
  tag-chip:
    rounded: "{rounded.chip}"
    padding: "4px 12px"
    height: "28px"
---

# Design System: StashtagAI

The design reference for agents and design tools (HAN-244). The code is the source of truth: tokens live in
`src/constants/theme.ts` (roles, kind colours, high-contrast overrides), `src/constants/palette.ts` (brand swatches) and
`src/components/themed-text.tsx` (type scale). If this file and the code disagree, the code wins; update this file.
`PRODUCT.md` › Accessibility & Inclusion and `AGENTS.md` › Accessibility override every rule here.

Values are React Native points (written as px for the format). Frontmatter lists the light theme; dark and
Increase Contrast values are in the prose and in `theme.ts`.

## Overview

**Creative North Star: "The Colour-Coded Pinboard"** (proposed in HAN-244, waiting for the board to confirm)

Stashtag is a pinboard you carry around. Each kind of save has its own bright, saturated colour, so you can tell what
something is at a glance (Eats is mint, Travel cobalt, Recipes aqua, Do indigo, Shop coral, Watch & read berry). The
rest of the UI stays calm and cool: a pale mist page, white cards with thin blue-grey borders, and ink text. That way
the kind colours and the one blue primary action are what stand out. Shapes are soft and rounded, and the type is
heavy and close-set, like a friendly consumer app rather than a productivity tool.

The board's brief (HAN-9, "Color theme.pdf" and "Home screen.pdf") set the palette, the 2-column kind tiles on Home and
the pin mark. Dark mode is a first-class appearance with its own palette, not an inverted light theme.

**Key Characteristics:**
- One colour per kind, used consistently on tiles, thumbnails, chips and map pins.
- Flat surfaces with tonal layering and borders. No shadows.
- Large rounded corners (18–22 pt) and pill chips.
- Native system fonts; icons come from `expo-symbols`.
- Every pair of colours is contrast-tested in light, dark and Increase Contrast.

## Colors

The palette is bright kind colours on a cool, quiet neutral base, with Cobalt as the one action colour.

### Primary
- **Cobalt** (#1F6FEB; dark #4C9BFF): primary buttons, the selected tab, focus and tint. Also the Travel colour.
  Text in this colour uses **Link Cobalt** (#1A64D6), because Cobalt is only 4.4:1 on Mist.

### Kind colours (tile fill / text on it / chip fill / chip text, light)
- **Mint**, Eats (#19C48D): Ink text on it, never white (white is 2.25:1). Chip #D1F3E8 with #0A6E4F text.
- **Cobalt**, Travel (#1F6FEB): white text on it (4.6:1). Chip #D2E2FB with #1A4FB5 text.
- **Aqua**, Recipes (#3DD9D6): Ink text on it. Chip #D8F7F7 with #0B6563 text.
- **Indigo**, Do (#5A5CF0): white text on it (5.0:1). Chip #DEDEFC with #3E3FC2 text.
- **Coral**, Shop (#FF8A5B): Ink text on it (white is 2.3:1). Chip #FFE3D6 with #A83F12 text.
- **Berry**, Watch & read (#C2367A): white text on it (5.1:1). Chip #FADBEA with #9C2160 text.
- In dark mode the kind colours are lighter (`Palette.dark`) and all text on them is Night.

### Neutral
- **Ink** (#0B1B2B) / **Cloud** (#EAF3FF, dark): body text.
- **Slate** (#52627A) / #93A6BF (dark): secondary text.
- **Mist** (#F4F9FF) / **Night** (#0A1420): page background.
- **White** / **Surface** (#122233): cards, rows and inputs.
- **Selected** (#E4EEFB / #1B3048): selected rows and secondary buttons.
- **Border** (#D5E3F5 / #1F3550): card outlines (decorative). **Input border** (#69788F / #6A84A3): text field
  outlines, at least 3:1 because the outline is the field's only edge.
- **Danger** (#C9252B / #FF6B6B) and **Success** (#0A7A55 / #3DE0A6). Text on them is white in light mode and Night in
  dark mode.

### Named Rules
**The Tested Pair Rule.** A colour pair doesn't exist until it's in `src/constants/__tests__/theme.test.ts`: at least
4.5:1 for text and 3:1 for icons, large text and input outlines, in light, dark and Increase Contrast
(`HighContrastColors`).

**The Kind-Is-Not-Only-Colour Rule.** A kind colour always comes with the kind's icon or name. Colour never identifies
a kind on its own.

**The One Blue Action Rule.** Cobalt fill is for the main action on a screen (for example "Stash a link"). Secondary
actions use the Selected fill.

## Typography

**Fonts:** the platform's system font (SF Pro on iOS, Roboto on Android). On web, Spline Sans, then Inter, then
system-ui. Monospace only for codes. Weights are heavy (500 for body, 700–800 for headings), with slightly negative
tracking on large headings.

### Hierarchy
- **Title** (600, 48/52): rare hero text.
- **Heading** (800, 36/42, −0.8): screen titles, for example "Your stash".
- **Subtitle** (600, 32/44).
- **Section title** (700, 22/28, −0.3): section headers, for example "Recently stashed".
- **Default bold** (700, 17/22): row and tile titles.
- **Default** (500, 16/24): body text.
- **Small** / **Small bold** (500 or 700, 14/20): meta lines, chips, captions.
- **Code** (mono, 12).

All text scales with Dynamic Type / font scale. Don't cap scaling with `maxFontSizeMultiplier` unless a layout truly
can't wrap, and say why in a comment.

## Layout

- Single column on phones. `Screen` pads pages by 24 pt (`Spacing.four`) and respects safe areas.
- Content is capped at 1200 pt wide (`MaxContentWidth`), so it fills iPhones and iPads and only gets side margins on a
  landscape 13" iPad.
- Home: 2-column grid of kind tiles, then a "Recently stashed" list of rows, with the primary action at the bottom.
- Spacing scale: 2, 4, 8, 16, 24, 32, 64. Gaps between cards are usually 8–16.
- Bottom navigation bar with a 2 pt top border. Tabs are at least 52 pt tall, and the bar pads above the home indicator.

## Elevation & Depth

No shadows. Depth comes from tonal layering (Mist page → White card → Selected state, and Night → Surface in dark) and
2 pt hairline borders in the Border colour. Under Increase Contrast, borders darken to #69788F / #6A84A3 so cards keep
a 3:1 edge.

## Shapes

- Radii: thumbnails 12, buttons 16, rows and inputs 18 (`Radius.row`), kind tiles 22 (`Radius.tile`), chips and tab
  pills fully rounded (`Radius.chip`).
- Borders: 2 pt hairline on cards and rows, 1 pt on inputs and chips.
- The pin mark (`src/constants/brand.ts`) is the only illustrative shape. It also draws the map pins.

## Components

- **Button** (`button.tsx`): primary has a Cobalt fill with onTint text. Secondary has the Selected fill with Ink text.
  Default height is 48, large is 58 with radius 18. Pressed is 0.8 opacity, disabled or loading is 0.5. It can show an
  optional leading icon.
- **Kind tile** (`kind-tile.tsx`): the signature component. A full kind-colour fill, at least 132 tall, radius 22,
  padding 16. Icon at the top, kind name in Default bold, then a subtitle.
- **Stash row** (`stash-row.tsx`): a White card with a 2 pt border, radius 18 and padding 10. It has a 52 pt
  kind-colour thumbnail with the kind icon, a bold title, a "Kind · from Instagram" meta line in Slate, and a tag chip
  at the end.
- **Tag chip** (`tag-chip.tsx`): a pill with the kind's chip fill and chip-text colour. It shows `#tag` in Small bold
  and is at least 28 tall. A pressable chip uses `hitSlop` to reach 44, which Android cuts off at the parent's edge
  (HAN-244 audit), so its target is smaller there.
- **Text field** (`text-field.tsx`): White fill, 1 pt Input border (Danger when the value is invalid), radius 18, at
  least 52 tall.
- **Bottom nav** (`bottom-nav.tsx`): Home, Shopping list, Nudges and Profile tabs, each an icon with a label. The
  selected tab gets a filled icon, a pill behind it and a bold label, so it doesn't rely on colour, and it's announced
  as selected.
- **Toast** (`toast.tsx`) appears without animation. **Progress steps**, **done check**, **home picks**, the
  **tutorial** and the **place map** animate, and they respect Reduce Motion (`use-reduce-motion.ts`).

## Do's and Don'ts

### Do:
- **Do** read colours through `useTheme()` / `useKindColors()` and the role names in `theme.ts`. Don't use raw hex in
  screens.
- **Do** use Ink text on Mint, Aqua and Coral, and white text on Cobalt, Indigo and Berry in light mode. Use Night text
  on every kind colour in dark mode.
- **Do** use `ThemedText` types for text and `Spacing` / `Radius` tokens for layout.
- **Do** make touch targets at least 44 pt / 48 dp with the control's own box (`minWidth` / `minHeight`, padding or a
  transparent wrapper), with 8 dp between neighbours. `hitSlop` doesn't count: Android ignores it outside the parent.
- **Do** give every motion a Reduce Motion path (`useReduceMotion`).
- **Do** use `expo-symbols` for icons (SF Symbols on iOS, Material Symbols on Android), including chevrons.

### Don't:
- **Don't** put white text on Mint, Aqua or Coral (2.25–2.3:1).
- **Don't** use Cobalt #1F6FEB for text on Mist. Use Link Cobalt #1A64D6.
- **Don't** add shadows, gradients or glass effects. The system is flat and tonal.
- **Don't** show a kind by colour alone.
- **Don't** add a colour without adding its pairs to `theme.test.ts`.
- **Don't** use the Border colour (#D5E3F5) for input outlines. It is below 3:1.
- **Don't** use `theme.tint` as a text colour. Use `theme.link`.
