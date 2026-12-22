// HAN-245: Stashtag's MCP server for Claude and ChatGPT (plan on HAN-154). Stateless Streamable HTTP with JSON
// responses only: no sessions, no SSE, nothing kept between requests. Read-only: three tools, each one RPC.
//   GET  <base>/.well-known/oauth-protected-resource   RFC 9728 metadata (the 401 points here)
//   POST <base>                                         JSON-RPC: initialize, ping, tools/list, tools/call
// Every POST needs an assistant access token (see auth.ts); without one the answer is 401 + WWW-Authenticate with
// resource_metadata, which is how Claude and ChatGPT discover Supabase Auth and start OAuth.
// Protocol: the initialize-based revisions (2025-03-26 to 2025-11-25). A 2026-07-28 client probes with a modern
// request first; a 400 without a modern error code makes it fall back to initialize.
import { type JwksSource, verifyToken } from "./auth.ts";
import { type Geocoder, parseGet, parseLists, parseSearch, ToolInputError, TOOLS, UNTRUSTED_NOTE } from "./tools.ts";

export const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SERVER_INFO = { name: "stashtag", title: "Stashtag", version: "1.0.0" };
const INSTRUCTIONS =
  "Stashtag holds places, recipes and other things the user saved from Instagram, TikTok and Pinterest posts. " +
  "Use search_my_stashes to find them, list_my_lists to see how they're organized and get_stash_item for one item's " +
  "details. Read-only: nothing can be added or changed from here. " + UNTRUSTED_NOTE;
const MAX_BODY = 64 * 1024;

// Browsers send Origin; the assistants' servers don't. A bearer token is still required either way.
const ORIGINS = [
  /^https:\/\/(.+\.)?claude\.ai$/, /^https:\/\/(.+\.)?claude\.com$/, /^https:\/\/(.+\.)?anthropic\.com$/,
  /^https:\/\/(.+\.)?chatgpt\.com$/, /^https:\/\/(.+\.)?openai\.com$/,
  /^https:\/\/(.+\.)?grok\.com$/, /^https:\/\/(.+\.)?x\.ai$/, /^https:\/\/gemini\.google\.com$/,
  /^https:\/\/(.+\.)?stashtag\.ai$/,
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/, // MCP Inspector
];

export interface Deps {
  /** Public URL of this function, e.g. https://<ref>.supabase.co/functions/v1/mcp. Must match what users paste. */
  resource: string;
  supabaseUrl: string;
  anonKey: string;
  jwks: JwksSource;
  geocoder: Geocoder;
  fetchFn?: typeof fetch;
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-method, mcp-name, last-event-id",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-expose-headers": "www-authenticate, mcp-protocol-version",
};

const respond = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { ...CORS, ...(body === null ? {} : { "content-type": "application/json" }), ...headers },
  });
const rpcError = (id: unknown, code: number, message: string, status = 200) =>
  respond({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, status);

export const metadataUrl = (resource: string) => `${resource}/.well-known/oauth-protected-resource`;

export function protectedResourceMetadata(d: Pick<Deps, "resource" | "supabaseUrl">) {
  return {
    resource: d.resource,
    authorization_servers: [`${d.supabaseUrl}/auth/v1`],
    bearer_methods_supported: ["header"],
    resource_name: "Stashtag",
    resource_documentation: "https://stashtag.ai/",
  };
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  const log = d.log ?? ((l) => console.log(JSON.stringify(l)));
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  // RFC 9728. Served under the function because Supabase owns the origin's /.well-known; the 401 points here.
  if (path.endsWith("/.well-known/oauth-protected-resource") || path.endsWith("/oauth-protected-resource")) {
    if (req.method !== "GET") return respond({ error: "method_not_allowed" }, 405, { allow: "GET" });
    return respond(protectedResourceMetadata(d), 200, { "cache-control": "public, max-age=3600" });
  }

  const origin = req.headers.get("origin");
  if (origin && !ORIGINS.some((re) => re.test(origin))) {
    log({ event: "origin_rejected", origin });
    return respond({ error: "origin not allowed" }, 403);
  }

  // Stateless JSON server: no GET stream and no sessions to delete.
  if (req.method !== "POST") return respond({ error: "method_not_allowed" }, 405, { allow: "POST, OPTIONS" });

  // ---- Auth: 401 + resource_metadata until the client has an assistant token for this resource.
  const challenge = (error?: string) => {
    const params = [`resource_metadata="${metadataUrl(d.resource)}"`];
    if (error) params.push(`error="${error}"`, `error_description="Sign in to Stashtag again"`);
    return respond({ error: error ?? "unauthorized" }, 401, { "www-authenticate": `Bearer ${params.join(", ")}` });
  };
  const auth = req.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(\S+)$/i.exec(auth)?.[1];
  if (!token) return challenge();
  const verified = await verifyToken(token, {
    jwks: d.jwks,
    issuer: `${d.supabaseUrl}/auth/v1`,
    audience: d.resource,
    now: d.now,
  });
  if ("error" in verified) {
    log({ event: "token_rejected", reason: verified.error });
    return challenge("invalid_token");
  }
  const { claims } = verified;

  // ---- Protocol version (header), then the JSON-RPC message.
  const version = req.headers.get("mcp-protocol-version");
  if (version && !SUPPORTED_VERSIONS.includes(version)) {
    // -32600 (not a 2026 "modern" error code) so a 2026-07-28 client falls back to initialize.
    return rpcError(null, -32600, `Unsupported MCP-Protocol-Version ${version}. Supported: ${SUPPORTED_VERSIONS.join(", ")}`, 400);
  }
  const raw = await req.text();
  if (raw.length > MAX_BODY) return rpcError(null, -32600, "Request too large", 413);
  let msg: { jsonrpc?: string; id?: unknown; method?: unknown; params?: Record<string, unknown> };
  try {
    msg = JSON.parse(raw);
  } catch {
    return rpcError(null, -32700, "Parse error", 400);
  }
  if (Array.isArray(msg)) return rpcError(null, -32600, "Batches are not supported", 400);
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return rpcError(null, -32600, "Invalid request", 400);

  // A response or notification from the client (no method, or no id): accepted, nothing to say back.
  if (typeof msg.method !== "string" || msg.id === undefined || msg.id === null) {
    return new Response(null, { status: 202, headers: CORS });
  }
  const { id, method } = msg;
  const params = msg.params && typeof msg.params === "object" ? msg.params : {};

  switch (method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return respond({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        },
      });
    }
    case "ping":
      return respond({ jsonrpc: "2.0", id, result: {} });
    case "tools/list":
      return respond({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    case "tools/call": {
      const name = params.name;
      const args = params.arguments ?? {};
      if (typeof name !== "string" || !TOOLS.some((t) => t.name === name)) {
        return rpcError(id, -32602, `Unknown tool: ${String(name)}`);
      }
      if (typeof args !== "object" || Array.isArray(args)) return rpcError(id, -32602, "arguments must be an object");
      const started = (d.now ?? Date.now)();
      const result = await callTool(name, args as Record<string, unknown>, token, d);
      log({ event: "tool_call", tool: name, client_id: claims.client_id, ok: !result.isError, ms: (d.now ?? Date.now)() - started });
      return respond({ jsonrpc: "2.0", id, result });
    }
    case "server/discover":
      // 2026-07-28 probe: a plain 400 tells a dual-era client to fall back to initialize.
      return rpcError(id, -32600, `This server speaks MCP ${SUPPORTED_VERSIONS.join(", ")}; use initialize.`, 400);
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

interface ToolResult {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

const toolError = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });

async function callTool(name: string, args: Record<string, unknown>, token: string, d: Deps): Promise<ToolResult> {
  let rpc: string, body: Record<string, unknown>;
  const extra: Record<string, unknown> = {};
  try {
    if (name === "search_my_stashes") {
      const a = parseSearch(args);
      if (a.p_near && a.p_lat === undefined) {
        const place = await d.geocoder.lookup(a.p_near);
        if (place) {
          a.p_lat = place.lat;
          a.p_lng = place.lng;
          extra.near_resolved = { address: place.address, lat: place.lat, lng: place.lng };
        } else {
          extra.near_resolved = null; // matched against addresses and list names instead
        }
      }
      rpc = "mcp_search_items";
      body = { ...a };
    } else if (name === "list_my_lists") {
      rpc = "mcp_list_lists";
      body = parseLists(args);
    } else {
      rpc = "mcp_get_item";
      body = parseGet(args);
    }
  } catch (e) {
    if (e instanceof ToolInputError) return toolError(e.message);
    throw e;
  }

  let res: Response;
  try {
    res = await (d.fetchFn ?? fetch)(`${d.supabaseUrl}/rest/v1/rpc/${rpc}`, {
      method: "POST",
      headers: { apikey: d.anonKey, authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return toolError("Stashtag didn't answer in time. Try again in a moment.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // The RPCs raise these with a hint; their messages are written for the user.
    if (data?.hint === "premium_required" || data?.hint === "not_found" || data?.hint === "not_signed_in" || data?.code === "22023") {
      return toolError(String(data.message));
    }
    (d.log ?? ((l) => console.log(JSON.stringify(l))))({ event: "rpc_failed", rpc, status: res.status, code: data?.code });
    return toolError("Stashtag couldn't run that just now. Try again in a moment.");
  }
  const structured = { ...(data ?? {}), ...extra, note: UNTRUSTED_NOTE };
  return { content: [{ type: "text", text: JSON.stringify(structured) }], structuredContent: structured };
}
