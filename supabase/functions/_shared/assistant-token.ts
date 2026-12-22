/**
 * HAN-245: true for an OAuth access token that Supabase Auth issued to an AI assistant (Claude, ChatGPT) for the MCP
 * connector. Those carry a client_id claim. Assistant tokens may only use the `mcp` function, so every other function
 * refuses them before acting for the user (delete-account above all).
 * The payload is read without verifying the signature: callers still verify the token with auth.getUser(), and a forged
 * token without client_id gains nothing because getUser rejects it.
 */
export function isAssistantToken(token: string): boolean {
  const payload = token.split(".")[1];
  if (!payload) return false;
  try {
    const b = atob(payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "="));
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0))));
    return typeof claims?.client_id === "string" && claims.client_id !== "";
  } catch {
    return false;
  }
}

export const ASSISTANT_TOKEN_ERROR = "AI assistant connections can only search your stashes.";
