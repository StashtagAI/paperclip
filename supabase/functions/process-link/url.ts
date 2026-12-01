// Server-side allowlist for the SOURCE link. Only fetch-caption.ts contacts these hosts (TikTok oEmbed, the pin page and
// short-link redirects, HAN-18, HAN-165); linked.ts never fetches them. The hosts live in _shared/link-filter.ts.
import { checkUrl, type Platform, platformForHost } from "../_shared/link-filter.ts";

export type { Platform };

/**
 * Same host and path rules as the app (HAN-19): profiles, encoded CRLF and `\@` host tricks are rejected. Returns
 * the normalised URL (https, lower-case host, no query/fragment); anything fetched downstream must use this, never
 * the raw string.
 */
export function parseAllowedUrl(raw: string): URL | null {
  const r = checkUrl(raw.trim());
  return r.ok ? new URL(r.url) : null;
}

export function platformOf(u: URL): Platform {
  return platformForHost(u.hostname.toLowerCase()) ?? "tiktok";
}
