// Verifies the assistant's access token (HAN-245): a Supabase Auth JWT from the OAuth 2.1 server, signed with the
// project's asymmetric key (ES256 or RS256), checked against the JWKS. HS256 tokens can't be verified this way and are
// refused. The token must be for this resource (aud, set by public.mcp_access_token_hook) and carry a client_id, so an
// app session token can't be replayed here and an assistant token for another resource isn't accepted.

export interface Claims {
  sub: string;
  client_id: string;
  exp: number;
  [k: string]: unknown;
}

export interface Jwk {
  kid?: string;
  kty: string;
  alg?: string;
  crv?: string;
  [k: string]: unknown;
}

export type JwksSource = (refresh: boolean) => Promise<Jwk[]>;

const ALGS: Record<string, { import: EcKeyImportParams | RsaHashedImportParams; verify: EcdsaParams | AlgorithmIdentifier }> = {
  ES256: { import: { name: "ECDSA", namedCurve: "P-256" }, verify: { name: "ECDSA", hash: "SHA-256" } },
  RS256: { import: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, verify: { name: "RSASSA-PKCS1-v1_5" } },
};

const b64url = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};
const json = (s: string) => JSON.parse(new TextDecoder().decode(b64url(s)));

/** JWKS fetched from Supabase Auth, cached for 10 minutes; an unknown kid refetches at most every 30 seconds. */
export function jwksFromUrl(url: string, fetchFn: typeof fetch = fetch, now: () => number = Date.now): JwksSource {
  let keys: Jwk[] = [];
  let fetchedAt = 0;
  return async (refresh) => {
    const age = now() - fetchedAt;
    if (age > 600_000 || (refresh && age > 30_000)) {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const body = await res.json();
        if (Array.isArray(body?.keys)) {
          keys = body.keys;
          fetchedAt = now();
        }
      }
    }
    return keys;
  };
}

/** The verified claims, or null with the reason (for logs only; the client just gets invalid_token). */
export async function verifyToken(
  token: string,
  opts: { jwks: JwksSource; issuer: string; audience: string; now?: () => number },
): Promise<{ claims: Claims } | { error: string }> {
  const parts = token.split(".");
  if (parts.length !== 3) return { error: "malformed" };
  let header: { alg?: string; kid?: string }, claims: Record<string, unknown>;
  try {
    header = json(parts[0]);
    claims = json(parts[1]);
  } catch {
    return { error: "malformed" };
  }
  const alg = header.alg && ALGS[header.alg];
  if (!alg) return { error: `alg ${header.alg} not accepted` };

  let jwk = (await opts.jwks(false)).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await opts.jwks(true)).find((k) => k.kid === header.kid);
  if (!jwk || (jwk.alg && jwk.alg !== header.alg)) return { error: "unknown key" };
  let ok = false;
  try {
    const { kid: _kid, key_ops: _ops, ext: _ext, use: _use, ...pub } = jwk;
    const key = await crypto.subtle.importKey("jwk", pub as JsonWebKey, alg.import, false, ["verify"]);
    ok = await crypto.subtle.verify(alg.verify, key, b64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch {
    ok = false;
  }
  if (!ok) return { error: "bad signature" };

  const now = Math.floor((opts.now ?? Date.now)() / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= now) return { error: "expired" };
  if (typeof claims.nbf === "number" && claims.nbf > now + 30) return { error: "not yet valid" };
  if (claims.iss !== opts.issuer) return { error: "wrong issuer" };
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(opts.audience)) return { error: "wrong audience" };
  if (claims.role !== "authenticated") return { error: "wrong role" };
  if (typeof claims.sub !== "string" || !claims.sub) return { error: "no subject" };
  if (typeof claims.client_id !== "string" || !claims.client_id) return { error: "not an OAuth token" };
  return { claims: claims as Claims };
}
