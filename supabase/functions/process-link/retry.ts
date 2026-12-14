// HAN-207: "Retry analysis". A link that ended as "needs more" can be read again once, with the video read forced on
// (speech, then on-screen text: home PC first, then the cloud model). Once per link: links.video_retry_at records it,
// and handler.ts sets it in the same atomic claim that starts the run, so two taps can't both get through.

/** Needs-more reasons (raw_content.fetch.reason) the video read can help with. */
export const VIDEO_RETRY_REASONS = ["no_items", "empty_caption", "recipe_incomplete"] as const;

export interface RetryLink {
  status: string;
  error: string | null;
  raw_content: unknown;
  video_retry_at?: string | null;
}

/** Link states a retry may start from. Failed links (HAN-77's Try again) can be added here once the board decides. */
const RETRYABLE: ((l: RetryLink, reason: string | undefined) => boolean)[] = [
  (l, reason) => l.status === "pending" && l.error === "needs_capture" && (VIDEO_RETRY_REASONS as readonly string[]).includes(reason ?? ""),
];

/** Why this link can't have its video retry, or null if it can. The codes go back to the app (links.error rules). */
export function videoRetryBlock(l: RetryLink): "video_retry_used" | "video_retry_not_needed" | "no_video" | null {
  if (l.video_retry_at) return "video_retry_used";
  const fetch = (l.raw_content as { fetch?: { reason?: unknown; has_video?: unknown } } | null)?.fetch;
  const reason = typeof fetch?.reason === "string" ? fetch.reason : undefined;
  if (!RETRYABLE.some((ok) => ok(l, reason))) return "video_retry_not_needed";
  // Recorded since HAN-207; older links don't say, so let the server find out.
  if (fetch?.has_video === false) return "no_video";
  return null;
}
