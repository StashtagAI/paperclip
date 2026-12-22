-- HAN-245: server half of the read-only MCP connector (plan on HAN-154, revision 2). Claude and ChatGPT sign the user in
-- through Supabase Auth's OAuth 2.1 server, and get an ordinary Supabase JWT with a client_id claim ("assistant token").
-- An assistant token may do exactly one thing: call the three mcp_* RPCs below, through the `mcp` Edge Function.
--   1. RESTRICTIVE policy on every table: rows are invisible and unwritable when the JWT carries a client_id.
--   2. PostgREST pre-request check: an assistant token can't call any other RPC either, because SECURITY DEFINER
--      functions (file_link, move_items, add_shared_list, ...) skip RLS.
--   3. Access-token hook: OAuth tokens get aud = the `mcp` function's URL (RFC 8707 audience), which the function checks.
--   4. mcp_search_items / mcp_list_lists / mcp_get_item: SECURITY DEFINER, the caller's own items only, Premium checked
--      on every call (refresh tokens outlive a subscription). is_premium stays service-role only (HAN-132).
-- Text matching: pg_trgm and a tsvector over name, tags, address, description and note. Both are expression indexes
-- rather than stored columns, so the app's `select *` on items doesn't start downloading a tsvector per row.

create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------------------------------------------------------
-- Search helpers (immutable, so they can back indexes)

create function public.mcp_tags_text(p_tags text[]) returns text
language sql immutable parallel safe set search_path = '' as $$
  select coalesce(array_to_string(p_tags, ' '), '')
$$;

create function public.mcp_item_doc(p_name text, p_tags text[], p_address text, p_description text, p_note text)
returns tsvector
language sql immutable parallel safe set search_path = '' as $$
  select setweight(to_tsvector('english'::regconfig, coalesce(p_name, '')), 'A')
    || setweight(to_tsvector('english'::regconfig, public.mcp_tags_text(p_tags)), 'B')
    || setweight(to_tsvector('english'::regconfig, coalesce(p_address, '')), 'B')
    || setweight(to_tsvector('english'::regconfig, coalesce(p_description, '') || ' ' || coalesce(p_note, '')), 'C')
$$;

-- Short fields only, for fuzzy matching ("ramn" -> "Ramen Bar") and substrings ("sushi" in "Sushisamba").
create function public.mcp_item_text(p_name text, p_tags text[], p_address text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select lower(coalesce(p_name, '') || ' ' || public.mcp_tags_text(p_tags) || ' ' || coalesce(p_address, ''))
$$;

-- These three stay executable by everyone: index expressions run as whoever writes the row. They're pure functions.

create index items_mcp_doc_idx on public.items
  using gin (public.mcp_item_doc(name, tags, address, description, note));
create index items_mcp_text_trgm_idx on public.items
  using gin (public.mcp_item_text(name, tags, address) extensions.gin_trgm_ops);
-- Radius search: a bounding box on (lat, lng) per user, then the exact haversine distance.
create index items_user_lat_lng_idx on public.items (user_id, lat, lng) where lat is not null;

-- ---------------------------------------------------------------------------------------------------------------------
-- The Premium gate and caller check every mcp_* RPC runs first

create function public.mcp_caller() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sign in to Stashtag to use it here.' using errcode = '42501', hint = 'not_signed_in';
  end if;
  if not public.is_premium(uid) then
    raise exception 'Your Stashtag Premium has ended, so this assistant can''t search your stashes. Renew Premium in the Stashtag app to keep using it.'
      using errcode = '42501', hint = 'premium_required';
  end if;
  return uid;
end $$;
revoke execute on function public.mcp_caller() from public, anon, authenticated;

-- Cut third-party text down before it goes to an assistant (prompt-injection risk 5: post text is untrusted).
create function public.mcp_clip(p_text text, p_max integer) returns text
language sql immutable parallel safe set search_path = '' as $$
  select case
    when p_text is null or btrim(p_text) = '' then null
    when length(p_text) <= p_max then btrim(p_text)
    else btrim(left(p_text, p_max - 1)) || '…'
  end
$$;
revoke execute on function public.mcp_clip(text, integer) from public, anon, authenticated;

-- One item as the tools return it. p_full adds the longer description and the opening hours.
create function public.mcp_item_json(p_item public.items, p_list_name text, p_kind public.list_kind, p_full boolean)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', p_item.id,
    'name', public.mcp_clip(p_item.name, 200),
    'kind', p_kind,
    'list', public.mcp_clip(p_list_name, 120),
    'address', public.mcp_clip(p_item.address, 300),
    'lat', p_item.lat,
    'lng', p_item.lng,
    'tags', (select coalesce(jsonb_agg(public.mcp_clip(t, 40)), '[]'::jsonb)
             from (select t from unnest(p_item.tags) t where btrim(t) <> '' limit 10) s),
    'description', public.mcp_clip(p_item.description, case when p_full then 2000 else 300 end),
    'note', public.mcp_clip(p_item.note, case when p_full then 2000 else 300 end),
    'my_rating', p_item.rating,
    'done', p_item.done_at is not null,
    'favorite', p_item.favorited_at is not null,
    'google_rating', p_item.google_rating,
    'google_rating_count', p_item.google_rating_count,
    'opening_hours', case when p_full then (
      select jsonb_agg(public.mcp_clip(d, 80))
      from (select jsonb_array_elements_text(p_item.opening_hours -> 'weekday') d
            where jsonb_typeof(p_item.opening_hours -> 'weekday') = 'array' limit 7) h) end,
    -- Source posts: the post it was stashed from first, then other posts that mention it (item_posts). http(s) only.
    'source_urls', (
      select jsonb_agg(u.url order by u.first desc, u.created_at)
      from (
        select l.url, l.id = p_item.link_id as first, l.created_at
        from public.links l
        where l.user_id = p_item.user_id and l.url ~* '^https?://'
          and (l.id = p_item.link_id
               or l.id in (select ip.link_id from public.item_posts ip where ip.item_id = p_item.id))
        order by l.id = p_item.link_id desc, l.created_at
        limit 3
      ) u),
    'app_url', 'https://app.stashtag.ai/item/' || p_item.id,
    'saved_at', p_item.created_at
  ))
$$;
revoke execute on function public.mcp_item_json(public.items, text, public.list_kind, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- The three tools

-- search_my_stashes. p_lat/p_lng/p_radius_km: the `near` place already geocoded by the function (or passed by the
-- assistant). p_near: the place as text, matched against address and list name for items that have no coordinates
-- (and for every item when it couldn't be geocoded).
create function public.mcp_search_items(
  p_query text default null,
  p_kind public.list_kind default null,
  p_near text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_radius_km double precision default 25,
  p_include_done boolean default false,
  p_limit integer default 10
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := public.mcp_caller();
  q text := nullif(btrim(left(coalesce(p_query, ''), 200)), '');
  near text := nullif(btrim(left(coalesce(p_near, ''), 120)), '');
  tsq tsquery;
  q_like text;
  near_like text;
  r double precision := least(greatest(coalesce(p_radius_km, 25), 0.1), 500);
  lim integer := least(greatest(coalesce(p_limit, 10), 1), 25);
  geo boolean := p_lat is not null and p_lng is not null;
  dlat double precision;
  dlng double precision;
  result jsonb;
begin
  if geo and (p_lat not between -90 and 90 or p_lng not between -180 and 180) then
    raise exception 'lat must be between -90 and 90 and lng between -180 and 180.' using errcode = '22023';
  end if;
  if q is not null then
    -- Any word may match (OR), best matches first: assistants often send several words ("cozy ramen spot").
    -- Kept as AND when it has a "-word" exclusion, which OR would turn into "anything without that word".
    tsq := websearch_to_tsquery('english'::regconfig, q);
    if position('!' in tsq::text) = 0 then
      tsq := replace(tsq::text, ' & ', ' | ')::tsquery;
    end if;
    if tsq::text = '' then
      tsq := null; -- only stop words: the trigram and substring matches below still apply
    end if;
    q_like := '%' || replace(replace(replace(lower(q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  if near is not null then
    near_like := '%' || replace(replace(replace(lower(near), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  if geo then
    dlat := r / 111.045;
    dlng := r / (111.045 * greatest(cos(radians(p_lat)), 0.01));
  end if;

  with hits as (
    select i, l.name as list_name, c.kind,
      case when geo and i.lat is not null then
        2 * 6371.0088 * asin(sqrt(
          power(sin(radians(i.lat - p_lat) / 2), 2)
          + cos(radians(p_lat)) * cos(radians(i.lat)) * power(sin(radians(i.lng - p_lng) / 2), 2)))
      end as distance_km,
      case when q is null then 0 else
        coalesce(ts_rank(public.mcp_item_doc(i.name, i.tags, i.address, i.description, i.note), tsq), 0)
        + coalesce(ts_rank(to_tsvector('english'::regconfig, l.name), tsq), 0) * 0.5
        + extensions.word_similarity(lower(q), public.mcp_item_text(i.name, i.tags, i.address))
      end as score
    from public.items i
    join public.lists l on l.id = i.list_id and l.user_id = uid
    join public.categories c on c.id = l.category_id and c.user_id = uid
    where i.user_id = uid
      and (p_kind is null or c.kind = p_kind)
      and (p_include_done or i.done_at is null)
      and (q is null
        or (tsq is not null and public.mcp_item_doc(i.name, i.tags, i.address, i.description, i.note) @@ tsq)
        or (tsq is not null and to_tsvector('english'::regconfig, l.name) @@ tsq)
        or public.mcp_item_text(i.name, i.tags, i.address) like q_like
        or lower(q) operator(extensions.<%) public.mcp_item_text(i.name, i.tags, i.address))
      and (
        (not geo and near is null)
        -- Inside the bounding box first (index), then the exact radius.
        or (geo and i.lat between p_lat - dlat and p_lat + dlat and i.lng between p_lng - dlng and p_lng + dlng)
        -- No coordinates (or the place couldn't be geocoded): fall back to the address or list name.
        or (near is not null and (not geo or i.lat is null)
            and (lower(coalesce(i.address, '')) like near_like or lower(l.name) like near_like))
      )
  )
  select coalesce(jsonb_agg(public.mcp_item_json(h.i, h.list_name, h.kind, false)
           || jsonb_strip_nulls(jsonb_build_object('distance_km', round(h.distance_km::numeric, 1)))
           order by h.rn), '[]'::jsonb)
    into result
  from (
    select hits.*, row_number() over (order by
      case when q is not null then hits.score end desc nulls last,
      hits.distance_km asc nulls last,
      (hits.i).created_at desc) as rn
    from hits
    where hits.distance_km is null or hits.distance_km <= r
  ) h
  where h.rn <= lim;

  return jsonb_build_object('items', result, 'count', jsonb_array_length(result), 'limit', lim);
end $$;

-- list_my_lists: the caller's own lists with their kind and item counts.
create function public.mcp_list_lists(p_kind public.list_kind default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := public.mcp_caller();
  result jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id,
      'name', public.mcp_clip(l.name, 120),
      'kind', c.kind,
      'category', public.mcp_clip(c.name, 80),
      'item_count', (select count(*) from public.items i where i.list_id = l.id and i.user_id = uid),
      'open_count', (select count(*) from public.items i where i.list_id = l.id and i.user_id = uid and i.done_at is null)
    ) order by c.kind, l.name), '[]'::jsonb)
    into result
  from public.lists l
  join public.categories c on c.id = l.category_id and c.user_id = uid
  where l.user_id = uid and (p_kind is null or c.kind = p_kind);
  return jsonb_build_object('lists', result, 'count', jsonb_array_length(result));
end $$;

-- get_stash_item: one of the caller's items, with the longer text and opening hours. Someone else's id looks missing.
create function public.mcp_get_item(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := public.mcp_caller();
  result jsonb;
begin
  select public.mcp_item_json(i, l.name, c.kind, true)
    into result
  from public.items i
  join public.lists l on l.id = i.list_id and l.user_id = uid
  join public.categories c on c.id = l.category_id and c.user_id = uid
  where i.id = p_id and i.user_id = uid;
  if result is null then
    raise exception 'No stash item with that id.' using errcode = 'P0002', hint = 'not_found';
  end if;
  return jsonb_build_object('item', result);
end $$;

revoke execute on function public.mcp_search_items(text, public.list_kind, text, double precision, double precision,
  double precision, boolean, integer) from public, anon;
revoke execute on function public.mcp_list_lists(public.list_kind) from public, anon;
revoke execute on function public.mcp_get_item(uuid) from public, anon;
grant execute on function public.mcp_search_items(text, public.list_kind, text, double precision, double precision,
  double precision, boolean, integer) to authenticated;
grant execute on function public.mcp_list_lists(public.list_kind) to authenticated;
grant execute on function public.mcp_get_item(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Assistant tokens can't touch tables: a RESTRICTIVE policy on every table in public, plus storage objects.
-- supabase/tests/database/mcp.test.sql fails CI if a new table is added without it.

-- The OAuth client of the caller's token, or null for app sessions. Reads the claims auth.jwt() reads.
create function public.jwt_client_id() returns text
language sql stable set search_path = '' as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'client_id', '')
$$;
revoke execute on function public.jwt_client_id() from public;
grant execute on function public.jwt_client_id() to anon, authenticated, service_role;

do $$
declare
  t regclass;
begin
  for t in
    select c.oid::regclass from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
  loop
    execute format(
      'create policy "no assistant tokens" on %s as restrictive for all to anon, authenticated '
      'using ((select public.jwt_client_id()) is null) with check ((select public.jwt_client_id()) is null)',
      t);
  end loop;
end $$;

create policy "no assistant tokens" on storage.objects as restrictive for all to anon, authenticated
  using ((select public.jwt_client_id()) is null) with check ((select public.jwt_client_id()) is null);

-- ---------------------------------------------------------------------------------------------------------------------
-- PostgREST runs this before every request. Assistant tokens may only call the three mcp_* RPCs; everything else
-- (tables, views, and SECURITY DEFINER RPCs that skip RLS) is refused. Normal sessions are untouched.

create function public.mcp_pre_request() returns void
language plpgsql stable set search_path = '' as $$
begin
  if public.jwt_client_id() is not null
     and coalesce(current_setting('request.path', true), '')
       !~ '^(/rest/v1)?/rpc/mcp_(search_items|list_lists|get_item)$' then
    raise exception 'Assistant connections can only use the Stashtag connector.' using errcode = '42501';
  end if;
end $$;
revoke execute on function public.mcp_pre_request() from public;
grant execute on function public.mcp_pre_request() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request = 'public.mcp_pre_request';
notify pgrst, 'reload config';

-- ---------------------------------------------------------------------------------------------------------------------
-- Custom access token hook (enabled in Authentication > Hooks). OAuth tokens (client_id present) get their audience
-- set to the `mcp` function's URL, derived from the issuer so it works on any project. App sessions are unchanged.

create function public.mcp_access_token_hook(event jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  claims jsonb := event -> 'claims';
  iss text := claims ->> 'iss';
begin
  if coalesce(claims ->> 'client_id', '') <> '' and iss ~ '^https://[^/]+/auth/v1$' then
    claims := jsonb_set(claims, '{aud}', to_jsonb(left(iss, length(iss) - length('/auth/v1')) || '/functions/v1/mcp'));
    return jsonb_set(event, '{claims}', claims);
  end if;
  return event;
end $$;
revoke execute on function public.mcp_access_token_hook(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.mcp_access_token_hook(jsonb) to supabase_auth_admin;
