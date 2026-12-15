// Row shapes for supabase/migrations/20261106000000_init_schema.sql.
// Replace with `supabase gen types typescript` once the project is linked.
import type { Platform } from '@/lib/link-filter';

export const KINDS = ['eats', 'travel', 'recipes', 'do', 'shop', 'watch'] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_LABELS: Record<Kind, string> = {
  eats: 'Eats',
  travel: 'Travel',
  recipes: 'Recipes',
  do: 'Do',
  shop: 'Shop',
  watch: 'Watch & read',
};

/** Tile subtitles on Home (design brief, "Home screen.pdf"). */
export const KIND_SUBTITLES: Record<Kind, string> = {
  eats: 'Cafés and restaurants',
  travel: 'Places, tips, ideas',
  recipes: 'To cook next',
  do: 'Things to try',
  shop: 'Things to buy',
  watch: 'Shows, films, books',
};

/** What "done" means for an item of each kind, e.g. "3 of 8 tried" (HAN-41). */
export const DONE_LABELS: Record<Kind, string> = {
  eats: 'Tried',
  travel: 'Visited',
  recipes: 'Cooked',
  do: 'Done',
  shop: 'Bought',
  watch: 'Watched',
};

export const PLATFORM_LABELS: Record<Platform, string> = {
  instagram: 'Instagram',
  tiktok: 'TikTok',
  pinterest: 'Pinterest',
};

export type LinkStatus = 'pending' | 'processing' | 'done' | 'failed';

export type LinkRow = {
  id: string;
  url: string;
  platform: Platform;
  status: LinkStatus;
  error: string | null;
  tags: string[];
  created_at: string;
};

export type CategoryRow = { id: string; kind: Kind; name: string };

export type ListRow = { id: string; category_id: string; name: string; tags: string[] };

export type ItemRow = {
  id: string;
  list_id: string;
  link_id: string | null;
  name: string;
  description: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  tags: string[];
  /** Set when the user changed the item, so it no longer reads as the post's own words. */
  edited_at: string | null;
  /** When the user marked it Visited/Tried/Cooked/Done (HAN-41); null if not yet. */
  done_at: string | null;
  /** When the user starred it as a favorite (HAN-123); null if not starred. */
  favorited_at: string | null;
  /** The user's own note and 1–5 star rating (HAN-45); process-link never writes these. */
  note: string;
  rating: number | null;
  /** Google's rating and hours for Eats items (HAN-83), filled in by the place-details function; null until found. */
  google_rating: number | null;
  google_rating_count: number | null;
  opening_hours: OpeningHours | null;
};

/** As place-details stores it: `day` 0 is Sunday; `weekday` is Google's Monday-to-Sunday lines. */
export type OpeningHours = {
  periods: { open: { day: number; hour: number; minute: number }; close?: { day: number; hour: number; minute: number } }[];
  weekday: string[];
  utc_offset_minutes: number | null;
};

/** A photo the user added to an item (HAN-45). `alt` is required and is what screen readers read out. */
export type ItemPhotoRow = {
  id: string;
  item_id: string;
  path: string;
  alt: string;
  width: number | null;
  height: number | null;
  created_at: string;
};

/** Text captured on the phone, the process-link request body's `captured` field (docs/extraction.md). */
export type Captured = {
  caption?: string;
  transcript?: string;
  ocr?: string;
  /** Ask process-link to read the post's stored pictures with vision (image posts where on-device OCR got too little, HAN-126). */
  read_images?: boolean;
};

/** Where an extracted field came from (process-link `item_sources`). */
export type FieldSource = 'capture' | 'linked_site' | 'places_lookup' | 'search';

/** What process-link stores in links.raw_content; every field is optional because older rows predate some of them. */
export type RawContent = {
  /** process-link is reading the post's caption (link-first capture, HAN-18). */
  reading?: boolean;
  /** Which step process-link is on while the link is "processing" (HAN-42, src/lib/progress.ts). */
  stage?: 'reading' | 'finding' | 'filing';
  caption?: string | null;
  /** "fetched" when the caption was read from the link server-side rather than captured on the phone. */
  caption_source?: 'fetched' | null;
  /** Link-first fetch: how, how long, estimated cost, and why it fell back to capture. */
  fetch?: {
    via?: string;
    ms?: number;
    cost_usd?: number;
    reason?: string;
    images?: string[];
    /** Whether the post had a video Retry analysis could read (HAN-207); absent on older links. */
    has_video?: boolean;
    /** This result came from Retry analysis (HAN-207). */
    retry_video?: boolean;
    /** The retry couldn't read the video (too long, a reader error…), so it was given back; why each stage didn't run. */
    video_unread?: string[];
  };
  transcript?: string | null;
  ocr?: string | null;
  linked_sites?: string[];
  unsorted?: boolean;
  list_id?: string;
  already_listed?: string[];
  /** The runner-up kind when the post fits two about equally (HAN-85); gone once the user has chosen (HAN-87). */
  alt_kind?: string;
  item_sources?: Record<string, Partial<Record<string, FieldSource>>>;
  item_source_urls?: Record<string, Partial<Record<string, string>>>;
  recipe_details?: Record<string, { ingredients: string[]; steps: string[] }>;
};

export type LinkDetail = LinkRow & {
  raw_content: RawContent | null;
  dismissed_at: string | null;
  /** When Retry analysis was used; a link gets one (HAN-207). */
  video_retry_at: string | null;
};

export type LinkItem = ItemRow & { list: Pick<ListRow, 'id' | 'name'> & { category: Pick<CategoryRow, 'kind' | 'name'> } };

/** A friend's list as returned by get_shared_list (HAN-50): the list as it is now, without the owner's ids. */
export type SharedList = {
  kind: Kind;
  category: string;
  list: string;
  tags: string[];
  items: SharedItem[];
};

export type SharedItem = Pick<ItemRow, 'name' | 'description' | 'address' | 'lat' | 'lng' | 'tags'> & {
  source_url: string | null;
  platform: Platform | null;
};

/** One shared post as get_shared_post returns it (HAN-174): only what the screen renders, nothing about the sender's account. */
export type SharedPost = {
  /** The sender's display name, or null if they haven't set one. */
  shared_by: string | null;
  /** The signed-in user is the sender. */
  own: boolean;
  url: string;
  platform: Platform;
  /** The signed-in user's own stash of the same post, if they have one. */
  stashed_link_id: string | null;
  items: SharedPostItem[];
};

export type SharedPostItem = Pick<ItemRow, 'name' | 'description' | 'address' | 'lat' | 'lng' | 'tags'> & {
  kind: Kind;
  category: string;
  list: string;
  ingredients: string[];
  steps: string[];
};

export type FeedbackReason = 'wrong_category' | 'wrong_items' | 'missed_items';

/** Why a user reported an item (item_reports.reason). */
export const REPORT_REASONS = ['not_in_post', 'wrong_place', 'wrong_category', 'wrong_details', 'duplicate', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  not_in_post: 'The post doesn’t mention this',
  wrong_place: 'Wrong address or map pin',
  wrong_category: 'Filed in the wrong list',
  wrong_details: 'Name or description is wrong',
  duplicate: 'Duplicate of another item',
  other: 'Something else',
};
