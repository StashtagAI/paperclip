// Supabase Edge Function `mcp` (HAN-245): Stashtag's read-only MCP server for Claude and ChatGPT. See handler.ts.
// Deploy with JWT verification off: the function checks the assistant's token itself, so it can answer the MCP spec's
// 401 + WWW-Authenticate instead of the gateway's plain 401.
//   supabase functions deploy mcp --no-verify-jwt
// Secrets: GOOGLE_PLACES_API_KEY (shared with process-link; the Geocoding API resolves `near`). Optional:
// MCP_RESOURCE_URL when the URL users paste isn't <SUPABASE_URL>/functions/v1/mcp (e.g. a custom domain).
import { jwksFromUrl } from "./auth.ts";
import { handle } from "./handler.ts";
import { geocoder } from "./tools.ts";

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const supabaseUrl = Deno.env.get("SUPABASE_URL")!.replace(/\/+$/, "");
const deps = {
  resource: (Deno.env.get("MCP_RESOURCE_URL") ?? `${supabaseUrl}/functions/v1/mcp`).replace(/\/+$/, ""),
  supabaseUrl,
  anonKey: Deno.env.get("SUPABASE_ANON_KEY")!,
  jwks: jwksFromUrl(`${supabaseUrl}/auth/v1/.well-known/jwks.json`),
  geocoder: geocoder({
    supabaseUrl,
    serviceKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    googleKey: Deno.env.get("GOOGLE_PLACES_API_KEY"),
  }),
};

Deno.serve((req) => handle(req, deps));
