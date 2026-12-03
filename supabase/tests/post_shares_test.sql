-- HAN-174: checks for post_shares, get_shared_post and stash_shared_post. Run against a scratch database that has every
-- migration applied (scripts/test-db.sh), as the postgres superuser:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/post_shares_test.sql
-- Everything runs in one transaction that is rolled back. Any failed assert aborts with an error.

begin;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000a1', 'sender@example.com', now()),
  ('00000000-0000-0000-0000-0000000000b1', 'friend@example.com', now()),
  ('00000000-0000-0000-0000-0000000000c1', 'other@example.com', now());
insert into public.profiles (user_id, display_name) values ('00000000-0000-0000-0000-0000000000a1', 'Sam');

-- Sender A: one post that filed two items in Eats > Restaurants > Denver (one with a private note, rating and done
-- mark), a second post in another list, and a post still processing. Friend B already has "restaurants" > "denver"
-- holding "hop alley" from elsewhere.
insert into public.links (id, user_id, url, platform, status, tags, raw_content) values
  ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1',
   'https://www.instagram.com/p/share1/', 'instagram', 'done', '{denvereats}',
   '{"caption":"PRIVATE OCR TEXT","ocr":"PRIVATE OCR TEXT","recipe_details":{"Hop Alley":{"ingredients":["noodles"],"steps":["eat"]},"Gone":{"ingredients":["x"],"steps":[]}},"item_sources":{"Hop Alley":{"address":"places_lookup"}}}'),
  ('10000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a1',
   'https://www.instagram.com/p/other/', 'instagram', 'done', '{}', '{}'),
  ('10000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000a1',
   'https://www.instagram.com/p/inflight/', 'instagram', 'processing', '{}', '{}');
insert into public.categories (id, user_id, kind, name) values
  ('20000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'eats', 'Restaurants'),
  ('20000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b1', 'eats', 'restaurants');
insert into public.lists (id, user_id, category_id, name, tags) values
  ('30000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'Denver', '{denver}'),
  ('30000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'Secret list', '{}'),
  ('30000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b1', '20000000-0000-0000-0000-0000000000b1', 'denver', '{}');
insert into public.items (user_id, list_id, link_id, name, description, address, lat, lng, note, rating, done_at) values
  ('00000000-0000-0000-0000-0000000000a1', '30000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-0000000000a1',
   'Hop Alley', 'Chinese, great noodles', '3500 Larimer St, Denver', 39.7, -104.9, 'PRIVATE NOTE', 5, now()),
  ('00000000-0000-0000-0000-0000000000a1', '30000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-0000000000a1',
   'Sunday Vinyl', 'Wine bar', null, null, null, '', null, null),
  ('00000000-0000-0000-0000-0000000000a1', '30000000-0000-0000-0000-0000000000a2', '10000000-0000-0000-0000-0000000000a2',
   'Other post item', '', null, null, null, '', null, null);

create temp table t (token text);
grant all on t to authenticated, anon;

-- A shares the post. The token comes from the database and can't be chosen.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
with s as (insert into public.post_shares (link_id) values ('10000000-0000-0000-0000-0000000000a1') returning token)
insert into t select token from s;
do $$ begin
  assert (select token ~ '^[0-9a-f]{32}$' from t), 'token is 32 hex chars';
  assert (select token from t) <> replace('10000000-0000-0000-0000-0000000000a1', '-', ''), 'token is not the post id';
  assert (select count(*) from public.post_shares) = 1, 'sender sees their share';
  begin
    insert into public.post_shares (token, link_id) values ('0123456789abcdef0123456789abcdef', '10000000-0000-0000-0000-0000000000a2');
    assert false, 'clients must not pick a token';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.post_shares set token = '0123456789abcdef0123456789abcdef';
    assert false, 'clients must not change a token';
  exception when insufficient_privilege then null;
  end;
  -- Unfinished posts can be shared but don't open until they're done.
  insert into public.post_shares (link_id) values ('10000000-0000-0000-0000-0000000000a3');
  assert public.get_shared_post((select token from public.post_shares where link_id = '10000000-0000-0000-0000-0000000000a3')) is null,
    'a post still processing does not open';
  assert (public.get_shared_post((select token from t))->>'own')::boolean, 'sender sees own=true';
end $$;

-- B can't see or make shares for A's posts.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
do $$ begin
  assert (select count(*) from public.post_shares) = 0, 'friend cannot read share rows';
  begin
    insert into public.post_shares (link_id) values ('10000000-0000-0000-0000-0000000000a2');
    assert false, 'friend must not share the sender''s post';
  exception when insufficient_privilege then null;
  end;
  delete from public.post_shares;
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.post_shares) = 2, 'friend''s delete touched nothing';
end $$;

-- Signed out: the link opens, with only the render fields.
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true);
do $$
declare
  p jsonb := public.get_shared_post((select token from t));
  body text := p::text;
begin
  assert p is not null, 'anyone with the link can open it';
  assert p->>'shared_by' = 'Sam', 'shared by the display name';
  assert not (p->>'own')::boolean, 'not own when signed out';
  assert p->'stashed_link_id' = 'null'::jsonb, 'nothing stashed signed out';
  assert p->>'url' = 'https://www.instagram.com/p/share1/', 'post url';
  assert jsonb_array_length(p->'items') = 2, 'only this post''s items';
  assert p->'items'->0->>'name' = 'Hop Alley' and p->'items'->0->>'category' = 'Restaurants' and p->'items'->0->>'list' = 'Denver',
    'item with where it was filed';
  assert p->'items'->0->'ingredients' = '["noodles"]'::jsonb, 'recipe details for the item';
  assert (select array_agg(k order by k) from jsonb_object_keys(p) k)
    = array['items', 'own', 'platform', 'shared_by', 'stashed_link_id', 'url'], 'top-level fields are exactly these';
  assert (select array_agg(k order by k) from jsonb_object_keys(p->'items'->0) k)
    = array['address', 'category', 'description', 'ingredients', 'kind', 'lat', 'list', 'lng', 'name', 'steps', 'tags'],
    'item fields are exactly these';
  assert body not like '%PRIVATE%', 'no note, caption or OCR';
  assert body not like '%sender@example.com%', 'no email';
  assert body not like '%0000000000a1%', 'no user, link, list or item ids';
  assert body not like '%Other post item%' and body not like '%Secret list%', 'no other posts or lists';
  assert public.get_shared_post('nope') is null, 'malformed token';
  assert public.get_shared_post('0123456789abcdef0123456789abcdef') is null, 'unknown token';
  assert public.get_shared_post(replace('10000000-0000-0000-0000-0000000000a1', '-', '')) is null, 'post id is not a token';
  begin
    perform public.stash_shared_post((select token from t), 'eats');
    assert false, 'signed out must not stash';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.post_shares;
    assert false, 'anon must not read share rows';
  exception when insufficient_privilege then null;
  end;
end $$;

-- B stashes it under Eats: an independent copy merged into B's own Restaurants > Denver.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
insert into public.items (user_id, list_id, name) values
  ('00000000-0000-0000-0000-0000000000b1', '30000000-0000-0000-0000-0000000000b1', 'hop alley');
do $$
declare
  r jsonb := public.stash_shared_post((select token from t), 'eats');
  again jsonb;
  l public.links;
begin
  assert not (r->>'own')::boolean and not (r->>'already')::boolean, 'a fresh copy';
  assert (r->>'added')::int = 1, 'one item added, the duplicate name skipped';
  assert (r->>'list_id')::uuid = '30000000-0000-0000-0000-0000000000b1', 'merged into B''s own list case-insensitively';
  select * into l from public.links where id = (r->>'link_id')::uuid;
  assert l.user_id = '00000000-0000-0000-0000-0000000000b1' and l.status = 'done', 'B owns a done link';
  assert l.raw_content->'already_listed' = '["Hop Alley"]'::jsonb, 'skipped item is reported';
  assert l.raw_content::text not like '%PRIVATE%', 'caption and OCR are not copied';
  assert l.raw_content->'recipe_details' is null, 'recipe details only for copied items';
  assert (select note from public.items where link_id = l.id) = '', 'no note copied';
  assert (select count(*) from public.item_posts where link_id = l.id) = 1, 'copied item counts the post';
  assert (public.get_shared_post((select token from t))->>'stashed_link_id')::uuid = l.id, 'view knows it is stashed';

  -- Re-stashing says so and copies nothing.
  again := public.stash_shared_post((select token from t), 'do');
  assert (again->>'already')::boolean and (again->>'link_id')::uuid = l.id, 'already stashed';
  assert (select count(*) from public.links where user_id = '00000000-0000-0000-0000-0000000000b1') = 1, 'no duplicate link';
  assert (select count(*) from public.categories where user_id = '00000000-0000-0000-0000-0000000000b1') = 1, 'no new category';
end $$;

-- The sender edits and deletes their item: B's copy doesn't change.
reset role;
update public.items set name = 'Sunday Vinyl (closed)' where link_id = '10000000-0000-0000-0000-0000000000a1' and name = 'Sunday Vinyl';
do $$ begin
  assert exists (select 1 from public.items where user_id = '00000000-0000-0000-0000-0000000000b1' and name = 'Sunday Vinyl'),
    'copy is independent of the sender''s edits';
end $$;

-- C stashes under a different kind: a new category with the sender's names under C's kind.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
do $$
declare
  r jsonb := public.stash_shared_post((select token from t), 'do');
begin
  assert (r->>'added')::int = 2, 'both items copied';
  assert (select c.kind from public.lists l join public.categories c on c.id = l.category_id where l.id = (r->>'list_id')::uuid) = 'do',
    'filed under the chosen kind';
  assert (select l.raw_content->'recipe_details'->'Hop Alley' from public.links l where l.id = (r->>'link_id')::uuid)
    = '{"ingredients":["noodles"],"steps":["eat"]}'::jsonb, 'recipe details copied for copied items';
  begin
    perform public.stash_shared_post((select token from t), null);
    assert false, 'a kind is required';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- A stashing their own post is a no-op. Turning the link off kills it; on again gives a new token.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
do $$
declare
  old text := (select token from t);
  fresh text;
begin
  assert (public.stash_shared_post(old, 'eats')->>'own')::boolean, 'own post';
  delete from public.post_shares where link_id = '10000000-0000-0000-0000-0000000000a1';
  assert public.get_shared_post(old) is null, 'turned off';
  insert into public.post_shares (link_id) values ('10000000-0000-0000-0000-0000000000a1') returning token into fresh;
  assert fresh <> old, 'turning it on issues a new token';
  assert public.get_shared_post(old) is null, 'the old link stays dead';
  assert public.get_shared_post(fresh) is not null, 'the new link works';
  perform public.delete_link('10000000-0000-0000-0000-0000000000a1');
  assert public.get_shared_post(fresh) is null, 'deleting the post kills the link';
  assert not exists (select 1 from public.post_shares where token = fresh), 'share row cascades';
end $$;

reset role;
select 'post_shares tests passed' as result;
rollback;
