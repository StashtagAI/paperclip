# MCP connector (Claude, ChatGPT)

Read-only, Premium-only access to a user's own stashes from their AI assistant. Plan: HAN-154 (revision 2). Server:
HAN-245. Consent page, Connected assistants screen, privacy policy and paywall: HAN-246.

Server URL users paste: `https://qzaijqrkriuhlqbwmyto.supabase.co/functions/v1/mcp`

## How a request is checked

1. **Edge Function `mcp`** (`supabase/functions/mcp`, deployed with `--no-verify-jwt`). With no valid token it
   answers 401 with `WWW-Authenticate: Bearer resource_metadata=".../functions/v1/mcp/.well-known/oauth-protected-resource"`.
   That metadata (RFC 9728) names Supabase Auth as the authorization server, so the assistant runs OAuth there (DCR,
   PKCE S256), and the user approves on our consent page.
2. The token must verify against the project's JWKS (ES256/RS256), with `iss` = `<project>/auth/v1`,
   `aud` = the server URL, `role` = `authenticated` and a `client_id`. App session tokens are refused.
3. Tools call `mcp_search_items`, `mcp_list_lists` and `mcp_get_item` through PostgREST **with the user's token**. Each
   RPC is `SECURITY DEFINER`, returns the caller's own items only, and checks `is_premium(auth.uid())` on every call.
   A lapsed or free user gets "Your Stashtag Premium has ended…". `is_premium` itself stays service-role only.
4. Everything else is closed to assistant tokens:
   - a RESTRICTIVE policy `"no assistant tokens"` on every table in `public` and on `storage.objects`
     (`supabase/tests/database/mcp.test.sql` fails CI if a new table lacks it);
   - `public.mcp_pre_request()` (PostgREST `db_pre_request`) refuses any path except the three `/rpc/mcp_*`, because
     SECURITY DEFINER RPCs such as `file_link` skip RLS;
   - every other Edge Function returns 403 for a token with `client_id` (`_shared/assistant-token.ts`).

`near` is geocoded once (Google Geocoding API, key `GOOGLE_PLACES_API_KEY`) and cached in `place_lookups` under
`mcp-near:<place>` for 30 days. Assistants can pass `lat`/`lng` to skip it.

Item text comes from strangers' posts, so results are structured JSON, descriptions and notes are cut (300 characters
in search, 2000 in `get_stash_item`), and each result says to treat that text as data.

## Phase 0 settings (Supabase dashboard)

| Setting | Where | Value |
|---|---|---|
| OAuth 2.1 server | Authentication › OAuth Server | Enabled |
| Dynamic client registration | Authentication › OAuth Server | On (Claude and ChatGPT register themselves) |
| Authorization path | Authentication › OAuth Server | `/oauth/consent` (joined to the Site URL; the Site URL itself doesn't change) |
| JWT signing key | Project Settings › JWT Keys | An ES256 (or RS256) key is the **current** key; the legacy HS256 secret is no longer used to sign |
| Access token hook | Authentication › Hooks › Customize Access Token (JWT) Claims | Postgres, `public.mcp_access_token_hook` |

Order matters: deploy the Edge Functions with the assistant-token guard and apply the migration **before** turning on
the OAuth server, so no assistant token can exist while those checks are missing.

## Premium for testers

Manual grants, as in `docs/premium.md`:

```sql
insert into public.entitlements (user_id, plan, source)
select id, 'premium', 'manual' from auth.users where email = 'tester@example.com'
on conflict (user_id) do update set plan = 'premium', source = 'manual', expires_at = null, updated_at = now();
```

## Deploy

```bash
supabase db push                                  # migration 20261222200000_mcp_connector.sql
supabase functions deploy mcp --no-verify-jwt
# The assistant-token guard (deploy each with its usual flags):
supabase functions deploy delete-account process-link place-details shop-links apple-token
supabase functions deploy entitlements --no-verify-jwt
```

## Rollback

- Turn off the OAuth server (Authentication › OAuth Server). Existing assistant tokens expire within an hour; the
  `mcp` function and the RPCs refuse them as soon as Premium or the token check fails.
- If the pre-request check misbehaves: `alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';`
