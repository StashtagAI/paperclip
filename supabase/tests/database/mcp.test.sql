-- HAN-245: the MCP connector's database side. Assistant tokens (a JWT with client_id) can't read or write any table,
-- can only reach the mcp_* RPCs through PostgREST, and those return the caller's own items only, to Premium callers
-- only. is_premium stays service-role only. Everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

create schema tests;
-- An app session (no client_id) or an assistant token (client_id set) for uid.
create function tests.login(uid uuid, client text default null) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object(
    'sub', uid, 'role', 'authenticated', 'client_id', client))::text, true);
end $$;
grant usage on schema tests to authenticated, anon;

-- A: Premium (manual grant). B: free, with items of their own. C: Premium expired.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000000a', 'a@example.com'),
  ('00000000-0000-4000-8000-00000000000b', 'b@example.com'),
  ('00000000-0000-4000-8000-00000000000c', 'c@example.com');
insert into public.entitlements (user_id, plan, source, expires_at) values
  ('00000000-0000-4000-8000-00000000000a', 'premium', 'manual', null),
  ('00000000-0000-4000-8000-00000000000c', 'premium', 'revenuecat', now() - interval '1 minute');

insert into public.categories (id, user_id, kind, name) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a', 'eats', 'Restaurants'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000a', 'travel', 'Trips'),
  ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-00000000000b', 'eats', 'Restaurants');
insert into public.lists (id, user_id, category_id, name) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Denver'),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c2', 'Japan'),
  ('00000000-0000-4000-8000-0000000000d3', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000c3', 'Denver');
insert into public.links (id, user_id, url, platform, status) values
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-00000000000a', 'https://www.instagram.com/p/RAMEN/', 'instagram', 'done');
-- Denver is 39.7392, -104.9903. Boulder is ~40 km away.
insert into public.items (id, user_id, list_id, link_id, name, description, address, lat, lng, tags, note, rating, done_at) values
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1',
   '00000000-0000-4000-8000-0000000000f1', 'Uncle Ramen Bar', repeat('Rich tonkotsu broth. ', 40), '2215 E Colfax Ave, Denver, CO',
   39.7401, -104.9600, '{ramen,noodles}', 'Go early', 5, null),
  ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1',
   null, 'Sushi Den', 'Omakase', '1487 S Pearl St, Denver, CO', 39.6893, -104.9805, '{sushi}', '', null, null),
  ('00000000-0000-4000-8000-0000000000e3', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1',
   null, 'Boulder Dushanbe Teahouse', 'Tea', '1770 13th St, Boulder, CO', 40.0150, -105.2770, '{tea}', '', null, null),
  ('00000000-0000-4000-8000-0000000000e4', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1',
   null, 'Old Pizza Place', 'Closed now', null, null, null, '{pizza}', '', null, now()),
  ('00000000-0000-4000-8000-0000000000e5', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1',
   null, 'Taco Truck', 'Al pastor', 'Federal Blvd, Denver', null, null, '{tacos}', '', null, null),
  ('00000000-0000-4000-8000-0000000000e6', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d2',
   null, 'Ichiran Ramen Shibuya', 'Solo booths', 'Shibuya, Tokyo', 35.6618, 139.7041, '{ramen}', '', null, null),
  ('00000000-0000-4000-8000-0000000000e9', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d3',
   null, 'Other Ramen Bar', 'B''s secret spot', 'Denver', 39.7392, -104.9903, '{ramen}', 'private', null, null);

-- ---------- is_premium is service-role only (HAN-132), and the internals aren't callable ----------
select ok(not has_function_privilege('authenticated', 'public.is_premium(uuid)', 'execute'), 'authenticated cannot call is_premium');
select ok(not has_function_privilege('anon', 'public.is_premium(uuid)', 'execute'), 'anon cannot call is_premium');
select ok(not has_function_privilege('authenticated', 'public.mcp_caller()', 'execute'), 'authenticated cannot call mcp_caller');
select ok(not has_function_privilege('authenticated', 'public.mcp_access_token_hook(jsonb)', 'execute'), 'authenticated cannot call the token hook');
select ok(has_function_privilege('supabase_auth_admin', 'public.mcp_access_token_hook(jsonb)', 'execute'), 'Auth can call the token hook');
select ok(not has_function_privilege('anon', 'public.mcp_search_items(text, list_kind, text, double precision, double precision, double precision, boolean, integer)', 'execute'), 'anon cannot search');
select tests.login('00000000-0000-4000-8000-00000000000a', 'claude-client');
select throws_ok($$select public.is_premium('00000000-0000-4000-8000-00000000000a')$$, '42501', null, 'assistant token cannot call is_premium');
reset role;

-- ---------- every table carries the restrictive policy ----------
select is(
  array(
    select c.oid::regclass::text from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
      and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'no assistant tokens'
                      and not p.polpermissive and p.polcmd = '*')
    order by 1),
  array[]::text[],
  'every public table has the restrictive "no assistant tokens" policy (add it to new tables)');
select ok(exists (select 1 from pg_policy where polrelid = 'storage.objects'::regclass and polname = 'no assistant tokens'
                  and not polpermissive), 'storage.objects has it too');

-- ---------- assistant tokens see no rows and write nothing; app sessions are unchanged ----------
select tests.login('00000000-0000-4000-8000-00000000000a');
select is((select count(*)::int from public.items), 6, 'app session: reads own items');
select tests.login('00000000-0000-4000-8000-00000000000a', 'claude-client');
select is((select count(*)::int from public.items), 0, 'assistant token: no items through the table');
select is((select count(*)::int from public.lists), 0, 'assistant token: no lists');
select is((select count(*)::int from public.links), 0, 'assistant token: no links');
select is((select count(*)::int from public.entitlements), 0, 'assistant token: no entitlement row');
select throws_ok($$insert into public.links (user_id, url, platform, status) values (auth.uid(), 'https://www.instagram.com/p/X/', 'instagram', 'pending')$$,
  '42501', null, 'assistant token: cannot insert a link');
update public.items set name = 'pwned' where user_id = '00000000-0000-4000-8000-00000000000a';
delete from public.items where user_id = '00000000-0000-4000-8000-00000000000a';
reset role;
select is((select count(*)::int from public.items where user_id = '00000000-0000-4000-8000-00000000000a' and name <> 'pwned'), 6,
  'assistant token: updates and deletes touch nothing');

-- ---------- PostgREST pre-request: assistant tokens reach the mcp_* RPCs and nothing else ----------
create function tests.pre_request(p_path text) returns void language plpgsql as $$
begin
  perform set_config('request.path', p_path, true);
  perform public.mcp_pre_request();
end $$;
grant execute on function tests.pre_request(text) to authenticated;
select tests.login('00000000-0000-4000-8000-00000000000a', 'claude-client');
select lives_ok($$select tests.pre_request('/rpc/mcp_search_items')$$, 'pre-request: assistant may call mcp_search_items');
select lives_ok($$select tests.pre_request('/rpc/mcp_get_item')$$, 'pre-request: assistant may call mcp_get_item');
select throws_ok($$select tests.pre_request('/rpc/file_link')$$, '42501', null, 'pre-request: assistant cannot call other RPCs');
select throws_ok($$select tests.pre_request('/rpc/my_plan')$$, '42501', null, 'pre-request: not even read-only ones');
select throws_ok($$select tests.pre_request('/items')$$, '42501', null, 'pre-request: assistant cannot read tables');
select throws_ok($$select tests.pre_request('/rpc/mcp_search_items/../file_link')$$, '42501', null, 'pre-request: exact paths only');
select lives_ok($$select tests.pre_request('/rest/v1/rpc/mcp_list_lists')$$, 'pre-request: with the gateway prefix too');
select throws_ok($$select tests.pre_request('/rpc/mcp_search_items_x')$$, '42501', null, 'pre-request: no lookalike names');
select tests.login('00000000-0000-4000-8000-00000000000a');
select lives_ok($$select tests.pre_request('/items')$$, 'pre-request: app sessions unaffected');
select lives_ok($$select tests.pre_request('/rpc/file_link')$$, 'pre-request: app sessions keep their RPCs');
reset role;

-- ---------- Premium is checked on every call ----------
select tests.login('00000000-0000-4000-8000-00000000000b', 'claude-client');
select throws_ok($$select public.mcp_search_items('ramen')$$, '42501',
  'Your Stashtag Premium has ended, so this assistant can''t search your stashes. Renew Premium in the Stashtag app to keep using it.',
  'free user: search refused with the Premium message');
select throws_ok($$select public.mcp_list_lists()$$, '42501', null, 'free user: lists refused');
select throws_ok($$select public.mcp_get_item('00000000-0000-4000-8000-0000000000e9')$$, '42501', null, 'free user: even their own item');
select tests.login('00000000-0000-4000-8000-00000000000c', 'claude-client');
select throws_ok($$select public.mcp_search_items()$$, '42501', null, 'expired Premium: refused');
reset role;
set local role anon;
select throws_ok($$select public.mcp_search_items()$$, '42501', null, 'anon: refused');
reset role;

-- ---------- own items only, and the search itself ----------
select tests.login('00000000-0000-4000-8000-00000000000a', 'claude-client');
create temp table r on commit drop as select public.mcp_search_items('ramen', p_include_done => true) as j;
select is((select jsonb_agg(x ->> 'name' order by x ->> 'name') from r, jsonb_array_elements(j -> 'items') x),
  '["Ichiran Ramen Shibuya", "Uncle Ramen Bar"]'::jsonb, 'search: own ramen items only, never B''s');
select is((select count(*)::int from r, jsonb_array_elements(j -> 'items') x where x ->> 'id' = '00000000-0000-4000-8000-0000000000e9'), 0,
  'search: another user''s item never comes back');
select is((select x -> 'source_urls' from r, jsonb_array_elements(j -> 'items') x where x ->> 'name' = 'Uncle Ramen Bar'),
  '["https://www.instagram.com/p/RAMEN/"]'::jsonb, 'search: source post url');
select ok((select length(x ->> 'description') <= 300 from r, jsonb_array_elements(j -> 'items') x where x ->> 'name' = 'Uncle Ramen Bar'),
  'search: long descriptions are truncated');
select is((select x ->> 'app_url' from r, jsonb_array_elements(j -> 'items') x where x ->> 'name' = 'Uncle Ramen Bar'),
  'https://app.stashtag.ai/item/00000000-0000-4000-8000-0000000000e1', 'search: app deep link');
select is(jsonb_array_length(public.mcp_search_items('ramn') -> 'items'), 2, 'search: typo still matches (trigram)');
select is(jsonb_array_length(public.mcp_search_items('Colfax') -> 'items'), 1, 'search: matches the address');
select is(jsonb_array_length(public.mcp_search_items('tonkotsu') -> 'items'), 1, 'search: matches the description');
select is(jsonb_array_length(public.mcp_search_items('noodles') -> 'items'), 1, 'search: matches tags');
select is(jsonb_array_length(public.mcp_search_items('ramen', 'travel') -> 'items'), 1, 'search: kind filter');
select is(jsonb_array_length(public.mcp_search_items('pizza') -> 'items'), 0, 'search: done items hidden by default');
select is(jsonb_array_length(public.mcp_search_items('pizza', p_include_done => true) -> 'items'), 1, 'search: include_done');
select is(jsonb_array_length(public.mcp_search_items('100%_') -> 'items'), 0, 'search: LIKE wildcards are escaped');
-- Near Denver, 25 km: Uncle Ramen and Sushi Den by distance, the Taco Truck (no coordinates) by its address. Not Boulder.
select is((select jsonb_agg(x ->> 'name') from jsonb_array_elements(
    public.mcp_search_items(p_near => 'Denver', p_lat => 39.7392, p_lng => -104.9903) -> 'items') x),
  '["Uncle Ramen Bar", "Sushi Den", "Taco Truck"]'::jsonb, 'near: radius by distance, then address fallback; Boulder is out');
select is(jsonb_array_length(public.mcp_search_items(p_lat => 39.7392, p_lng => -104.9903, p_radius_km => 60) -> 'items'), 3,
  'near: a bigger radius reaches Boulder');
select is(jsonb_array_length(public.mcp_search_items(p_near => 'Denver') -> 'items'), 4,
  'near: not geocoded, matched on address and list name (the Boulder teahouse is on the Denver list)');
select is((public.mcp_search_items(p_limit => 100) ->> 'limit')::int, 25, 'limit is capped at 25');
select throws_ok($$select public.mcp_search_items(p_lat => 91, p_lng => 0)$$, '22023', null, 'bad coordinates refused');

select is((select jsonb_agg(x ->> 'name' order by x ->> 'name') from jsonb_array_elements(public.mcp_list_lists() -> 'lists') x),
  '["Denver", "Japan"]'::jsonb, 'lists: own lists only');
select is((select (x ->> 'item_count')::int from jsonb_array_elements(public.mcp_list_lists('eats') -> 'lists') x), 5, 'lists: item count');
select is(public.mcp_get_item('00000000-0000-4000-8000-0000000000e1') #>> '{item,name}', 'Uncle Ramen Bar', 'get_item: own item');
select throws_ok($$select public.mcp_get_item('00000000-0000-4000-8000-0000000000e9')$$, 'P0002', 'No stash item with that id.',
  'get_item: another user''s item looks missing');
reset role;

-- ---------- access-token hook: OAuth tokens get the mcp audience, app sessions don't change ----------
select is(public.mcp_access_token_hook('{"user_id":"u","claims":{"aud":"authenticated","iss":"https://ref.supabase.co/auth/v1","client_id":"c1"}}') #>> '{claims,aud}',
  'https://ref.supabase.co/functions/v1/mcp', 'hook: OAuth token audience is the mcp function');
select is(public.mcp_access_token_hook('{"user_id":"u","claims":{"aud":"authenticated","iss":"https://ref.supabase.co/auth/v1"}}') #>> '{claims,aud}',
  'authenticated', 'hook: app sessions keep aud=authenticated');
select is(public.mcp_access_token_hook('{"user_id":"u","claims":{"aud":"authenticated","iss":"https://ref.supabase.co/auth/v1","client_id":"c1"},"authentication_method":"oauth_provider/authorization_code"}') -> 'authentication_method',
  '"oauth_provider/authorization_code"'::jsonb, 'hook: returns the whole event');

select * from finish();
rollback;
