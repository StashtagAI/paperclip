-- HAN-46: row level security regression tests. User A tries to read, change and borrow user B's rows in every table;
-- anon tries the same with no session. Run with scripts/test-db.sh (or `supabase test db`). Everything rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

-- auth.uid() reads request.jwt.claim.sub on older images and request.jwt.claims on newer ones: set both.
create schema tests;
create function tests.login(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
create function tests.anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
end $$;
grant usage on schema tests to authenticated, anon;

-- A = ...0a, B = ...0b. Links 1x, categories 2x, lists 3x, items 4x, link_feedback 5x, item photos 6x, feedback 7x, item reports 9x.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000000a', 'a@example.com'),
  ('00000000-0000-4000-8000-00000000000b', 'b@example.com');
insert into public.links (id, user_id, url, platform, status, raw_content) values
  ('00000000-0000-4000-8000-0000000001a0', '00000000-0000-4000-8000-00000000000a', 'https://www.instagram.com/p/AAA/', 'instagram', 'done', '{"caption":"A caption"}'),
  ('00000000-0000-4000-8000-0000000001b0', '00000000-0000-4000-8000-00000000000b', 'https://www.instagram.com/p/BBB/', 'instagram', 'done', '{"caption":"B secret caption"}');
insert into public.categories (id, user_id, kind, name) values
  ('00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-00000000000a', 'eats', 'A cafes'),
  ('00000000-0000-4000-8000-0000000002b0', '00000000-0000-4000-8000-00000000000b', 'eats', 'B secret cafes');
insert into public.lists (id, user_id, category_id, name) values
  ('00000000-0000-4000-8000-0000000003a0', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000002a0', 'A city'),
  ('00000000-0000-4000-8000-0000000003b0', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000002b0', 'B secret city');
insert into public.items (id, user_id, list_id, link_id, name) values
  ('00000000-0000-4000-8000-0000000004a0', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000003a0', '00000000-0000-4000-8000-0000000001a0', 'A place'),
  ('00000000-0000-4000-8000-0000000004b0', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000003b0', '00000000-0000-4000-8000-0000000001b0', 'B secret place');
insert into public.process_events (link_id, user_id, source, stage) values
  ('00000000-0000-4000-8000-0000000001a0', '00000000-0000-4000-8000-00000000000a', 'function', 'final'),
  ('00000000-0000-4000-8000-0000000001b0', '00000000-0000-4000-8000-00000000000b', 'function', 'final');
insert into public.link_feedback (id, link_id, user_id, rating) values
  ('00000000-0000-4000-8000-0000000005a0', '00000000-0000-4000-8000-0000000001a0', '00000000-0000-4000-8000-00000000000a', 'up'),
  ('00000000-0000-4000-8000-0000000005b0', '00000000-0000-4000-8000-0000000001b0', '00000000-0000-4000-8000-00000000000b', 'up');
insert into public.item_photos (id, user_id, item_id, path, alt) values
  ('00000000-0000-4000-8000-0000000006a0', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000004a0', '00000000-0000-4000-8000-00000000000a/00000000-0000-4000-8000-0000000004a0/a.jpg', 'A photo'),
  ('00000000-0000-4000-8000-0000000006b0', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000004b0', '00000000-0000-4000-8000-00000000000b/00000000-0000-4000-8000-0000000004b0/b.jpg', 'B secret photo');
insert into storage.objects (bucket_id, name) values
  ('item-photos', '00000000-0000-4000-8000-00000000000a/00000000-0000-4000-8000-0000000004a0/a.jpg'),
  ('item-photos', '00000000-0000-4000-8000-00000000000b/00000000-0000-4000-8000-0000000004b0/b.jpg');
insert into public.feedback (id, user_id, message) values
  ('00000000-0000-4000-8000-0000000007a0', '00000000-0000-4000-8000-00000000000a', 'A feedback'),
  ('00000000-0000-4000-8000-0000000007b0', '00000000-0000-4000-8000-00000000000b', 'B secret feedback');
insert into public.item_posts (item_id, link_id, user_id) values
  ('00000000-0000-4000-8000-0000000004a0', '00000000-0000-4000-8000-0000000001a0', '00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000004b0', '00000000-0000-4000-8000-0000000001b0', '00000000-0000-4000-8000-00000000000b');
insert into public.item_reports (id, user_id, item_id, reason, note) values
  ('00000000-0000-4000-8000-0000000009b0', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000004b0', 'other', 'B secret report');
insert into public.place_lookups (query_key, name, address) values ('cafe|city', 'Cafe', '1 Main St');
insert into public.search_lookups (query_key, fill) values ('cafe|city', '{}');

-- Every table is covered here. A new table fails this until it has RLS and a block below
-- (list_shares, list_share_recipients, share_recipient_lookups and profiles are covered in
-- supabase/tests/list_shares_test.sql; waitlist_signups and waitlist_attempts in waitlist.test.sql; admin_users in
-- admin_portal.test.sql; entitlements, plan_limits and stash_usage in premium.test.sql; post_shares in
-- supabase/tests/post_shares_test.sql).
select is(
  array(select c.relname::text from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1),
  array['admin_users', 'apple_tokens', 'categories', 'entitlements', 'feedback', 'item_photos', 'item_posts', 'item_reports', 'items', 'link_feedback', 'links', 'list_share_recipients', 'list_shares',
    'lists', 'place_lookups', 'plan_limits', 'post_shares', 'process_events', 'profiles', 'search_lookups', 'share_recipient_lookups', 'source_extractions',
    'stash_usage', 'waitlist_attempts', 'waitlist_signups'],
  'public tables are the ones these tests cover'
);
select is(
  array(select c.relname::text from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity),
  array[]::text[],
  'every public table has row level security on'
);
-- HAN-66: the server-only caches have no client grants at all, not just no policies (source_extractions: HAN-129).
select is(
  array(
    select t || ' ' || r || ' ' || p
    from unnest(array['public.place_lookups', 'public.search_lookups', 'public.source_extractions']) t,
      unnest(array['anon', 'authenticated']) r,
      unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
    where has_table_privilege(r, t, p)
  ),
  array[]::text[],
  'place_lookups, search_lookups and source_extractions: no table privileges for anon or authenticated'
);
-- HAN-112: Apple refresh tokens are server-only (apple-token and delete-account functions), even for their owner.
select is(
  array(
    select r || ' ' || p
    from unnest(array['anon', 'authenticated']) r,
      unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
    where has_table_privilege(r, 'public.apple_tokens', p)
  ),
  array[]::text[],
  'apple_tokens: no table privileges for anon or authenticated'
);

-- ---------- reads: A sees only A's rows ----------
select tests.login('00000000-0000-4000-8000-00000000000a');
select is((select array_agg(url) from public.links), array['https://www.instagram.com/p/AAA/'], 'links: A sees only own');
select is((select array_agg(name) from public.categories), array['A cafes'], 'categories: A sees only own');
select is((select array_agg(name) from public.lists), array['A city'], 'lists: A sees only own');
select is((select array_agg(name) from public.items), array['A place'], 'items: A sees only own');
select is((select count(*)::int from public.process_events), 1, 'process_events: A sees only own');
select is((select array_agg(id) from public.link_feedback), array['00000000-0000-4000-8000-0000000005a0'::uuid], 'link_feedback: A sees only own');
select throws_ok($$select * from public.feedback$$, '42501', null, 'feedback: no client reads, not even own');
select is((select array_agg(alt) from public.item_photos), array['A photo'], 'item_photos: A sees only own');
select is((select array_agg(name) from storage.objects where bucket_id = 'item-photos'), array['00000000-0000-4000-8000-00000000000a/00000000-0000-4000-8000-0000000004a0/a.jpg'], 'item-photos bucket: A sees only own files');
select is((select array_agg(item_id) from public.item_posts), array['00000000-0000-4000-8000-0000000004a0'::uuid], 'item_posts: A sees only own');
select is((select count(*)::int from public.item_reports), 0, 'item_reports: A cannot see B''s report');
select throws_ok($$select * from public.place_lookups$$, '42501', null, 'place_lookups: no client reads');
select throws_ok($$select * from public.search_lookups$$, '42501', null, 'search_lookups: no client reads');
select is((select count(*)::int from public.items where link_id = '00000000-0000-4000-8000-0000000001b0'), 0, 'items: filtering by B''s link_id finds nothing');

-- ---------- inserts: A cannot write as B or attach to B's rows ----------
select throws_ok($$insert into public.links (user_id, url, platform) values ('00000000-0000-4000-8000-00000000000b', 'https://www.instagram.com/p/X1/', 'instagram')$$,
  '42501', null, 'links: cannot insert for another user');
select throws_ok($$insert into public.links (url, platform, status) values ('https://www.instagram.com/p/X2/', 'instagram', 'done')$$,
  '42501', null, 'links: cannot insert as done');
select throws_ok($$insert into public.links (url, platform, raw_content) values ('https://www.instagram.com/p/X3/', 'instagram', '{"caption":"forged"}')$$,
  '42501', null, 'links: cannot insert raw_content');
select throws_ok($$insert into public.links (url, platform, error) values ('https://www.instagram.com/p/X4/', 'instagram', 'x')$$,
  '42501', null, 'links: cannot insert an error');
select lives_ok($$insert into public.links (url, platform) values ('https://www.instagram.com/p/X5/', 'instagram')$$,
  'links: can insert own pending link');
select throws_ok($$insert into public.categories (user_id, kind, name) values ('00000000-0000-4000-8000-00000000000b', 'eats', 'Planted')$$,
  '42501', null, 'categories: cannot insert for another user');
select throws_ok($$insert into public.lists (category_id, name) values ('00000000-0000-4000-8000-0000000002b0', 'Planted')$$,
  '42501', null, 'lists: cannot add a list to B''s category');
select throws_ok($$insert into public.lists (user_id, category_id, name) values ('00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000002b0', 'Planted')$$,
  '42501', null, 'lists: cannot insert for another user');
select throws_ok($$insert into public.items (list_id, link_id, name) values ('00000000-0000-4000-8000-0000000003a0', '00000000-0000-4000-8000-0000000001b0', 'Borrowed')$$,
  '42501', null, 'items: cannot cite B''s link_id');
select throws_ok($$insert into public.items (list_id, name) values ('00000000-0000-4000-8000-0000000003b0', 'Planted')$$,
  '42501', null, 'items: cannot add to B''s list');
select throws_ok($$insert into public.items (user_id, list_id, name) values ('00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000003b0', 'Planted')$$,
  '42501', null, 'items: cannot insert for another user');
select throws_ok($$insert into public.process_events (link_id, source, stage) values ('00000000-0000-4000-8000-0000000001b0', 'client', 'x')$$,
  '42501', null, 'process_events: cannot log against B''s link_id');
select throws_ok($$insert into public.process_events (link_id, source, stage) values ('00000000-0000-4000-8000-0000000001a0', 'function', 'final')$$,
  '42501', null, 'process_events: cannot forge function events');
select throws_ok($$insert into public.process_events (user_id, source, stage) values ('00000000-0000-4000-8000-00000000000b', 'client', 'x')$$,
  '42501', null, 'process_events: cannot insert for another user');
select lives_ok($$insert into public.process_events (link_id, source, stage) values ('00000000-0000-4000-8000-0000000001a0', 'client', 'x')$$,
  'process_events: can log own client event');
select throws_ok($$insert into public.link_feedback (link_id, rating) values ('00000000-0000-4000-8000-0000000001b0', 'down')$$,
  '42501', null, 'link_feedback: cannot rate B''s link_id');
select lives_ok($$insert into public.feedback (message, category, platform) values ('Love it', 'idea', 'ios')$$,
  'feedback: can send own');
select throws_ok($$insert into public.feedback (user_id, message) values ('00000000-0000-4000-8000-00000000000b', 'Planted')$$,
  '42501', null, 'feedback: cannot insert for another user');
select throws_ok($$insert into public.feedback (message, status) values ('Triaged', 'reviewed')$$,
  '42501', null, 'feedback: cannot insert already reviewed');
select throws_ok($$select public.user_storage_objects('00000000-0000-4000-8000-00000000000b')$$,
  '42501', null, 'user_storage_objects: not callable by clients');
select throws_ok($$insert into public.item_photos (item_id, path, alt) values ('00000000-0000-4000-8000-0000000004b0', '00000000-0000-4000-8000-00000000000a/00000000-0000-4000-8000-0000000004b0/x.jpg', 'x')$$,
  '42501', null, 'item_photos: cannot attach a photo to B''s item');
select throws_ok($$insert into public.item_photos (user_id, item_id, path, alt) values ('00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000004b0', '00000000-0000-4000-8000-00000000000b/00000000-0000-4000-8000-0000000004b0/x.jpg', 'x')$$,
  '42501', null, 'item_photos: cannot insert for another user');
select throws_ok($$insert into public.item_photos (item_id, path, alt) values ('00000000-0000-4000-8000-0000000004a0', '00000000-0000-4000-8000-00000000000b/00000000-0000-4000-8000-0000000004b0/b.jpg', 'x')$$,
  '42501', null, 'item_photos: cannot point own photo at B''s file');
select lives_ok($$insert into public.item_photos (item_id, path, alt) values ('00000000-0000-4000-8000-0000000004a0', '00000000-0000-4000-8000-00000000000a/00000000-0000-4000-8000-0000000004a0/c.jpg', 'A second photo')$$,
  'item_photos: can add a photo to own item');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('item-photos', '00000000-0000-4000-8000-00000000000b/00000000-0000-4000-8000-0000000004b0/x.jpg')$$,
  '42501', null, 'item-photos bucket: cannot upload into B''s folder');
select throws_ok($$insert into public.item_posts (item_id, link_id) values ('00000000-0000-4000-8000-0000000004a0', '00000000-0000-4000-8000-0000000001b0')$$,
  '42501', null, 'item_posts: no client writes');
select throws_ok($$insert into public.item_reports (item_id, reason) values ('00000000-0000-4000-8000-0000000004b0', 'other')$$,
  '42501', null, 'item_reports: cannot report B''s item');
select throws_ok($$insert into public.item_reports (user_id, item_id, reason) values ('00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000004a0', 'other')$$,
  '42501', null, 'item_reports: cannot insert for another user');
select lives_ok($$insert into public.item_reports (id, item_id, reason, snapshot) values ('00000000-0000-4000-8000-0000000009a0', '00000000-0000-4000-8000-0000000004a0', 'wrong_place', '{"name":"forged"}')$$,
  'item_reports: can report own item');
select is((select snapshot ->> 'name' from public.item_reports where id = '00000000-0000-4000-8000-0000000009a0'), 'A place', 'item_reports: client snapshot is ignored');
select throws_ok($$insert into public.place_lookups (query_key, name, address) values ('x', 'x', 'x')$$,
  '42501', null, 'place_lookups: no client writes');
select throws_ok($$insert into public.search_lookups (query_key, fill) values ('x', '{}')$$,
  '42501', null, 'search_lookups: no client writes');

-- ---------- updates: A cannot move own rows onto B's, or hand them to B ----------
select throws_ok($$update public.links set status = 'done' where id = '00000000-0000-4000-8000-0000000001a0'$$,
  '42501', null, 'links: clients cannot update links at all');
select throws_ok($$update public.items set link_id = '00000000-0000-4000-8000-0000000001b0' where id = '00000000-0000-4000-8000-0000000004a0'$$,
  '42501', null, 'items: cannot repoint own item at B''s link_id');
select throws_ok($$update public.items set list_id = '00000000-0000-4000-8000-0000000003b0' where id = '00000000-0000-4000-8000-0000000004a0'$$,
  '42501', null, 'items: cannot move own item into B''s list');
select throws_ok($$update public.lists set category_id = '00000000-0000-4000-8000-0000000002b0' where id = '00000000-0000-4000-8000-0000000003a0'$$,
  '42501', null, 'lists: cannot move own list into B''s category');
select throws_ok($$update public.categories set user_id = '00000000-0000-4000-8000-00000000000b' where id = '00000000-0000-4000-8000-0000000002a0'$$,
  '42501', null, 'categories: cannot hand own row to B');
select throws_ok($$update public.link_feedback set link_id = '00000000-0000-4000-8000-0000000001b0' where id = '00000000-0000-4000-8000-0000000005a0'$$,
  '42501', null, 'link_feedback: cannot repoint own feedback at B''s link_id (snapshot leak)');
select throws_ok($$update public.item_photos set item_id = '00000000-0000-4000-8000-0000000004b0' where id = '00000000-0000-4000-8000-0000000006a0'$$,
  '42501', null, 'item_photos: cannot move own photo onto B''s item');
select throws_ok($$update public.item_reports set item_id = '00000000-0000-4000-8000-0000000004b0' where id = '00000000-0000-4000-8000-0000000009a0'$$,
  '42501', null, 'item_reports: cannot repoint own report at B''s item (snapshot leak)');
select throws_ok($$update public.item_reports set user_id = '00000000-0000-4000-8000-00000000000b' where id = '00000000-0000-4000-8000-0000000009a0'$$,
  '42501', null, 'item_reports: cannot hand own report to B');
select is((select snapshot ->> 'name' from public.item_reports where id = '00000000-0000-4000-8000-0000000009a0'), 'A place', 'item_reports: own snapshot still A''s');
select lives_ok($$insert into public.item_reports (item_id, reason, note) values ('00000000-0000-4000-8000-0000000004a0', 'other', 'again')
  on conflict (item_id, user_id) do update set reason = excluded.reason, note = excluded.note$$,
  'item_reports: re-reporting own item replaces the report');
-- The snapshot is always rebuilt from A's own link, whatever the client sends.
update public.link_feedback set snapshot = '{"items":[{"name":"forged"}]}' where id = '00000000-0000-4000-8000-0000000005a0';
select is((select snapshot -> 'items' -> 0 ->> 'name' from public.link_feedback where id = '00000000-0000-4000-8000-0000000005a0'),
  'A place', 'link_feedback: client snapshot is ignored');

-- Updates and deletes aimed at B's rows match nothing (checked as the table owner below).
update public.categories set name = 'pwned' where id = '00000000-0000-4000-8000-0000000002b0';
update public.lists set name = 'pwned' where id = '00000000-0000-4000-8000-0000000003b0';
update public.items set name = 'pwned' where id = '00000000-0000-4000-8000-0000000004b0';
update public.link_feedback set rating = 'down' where id = '00000000-0000-4000-8000-0000000005b0';
update public.item_photos set alt = 'pwned' where id = '00000000-0000-4000-8000-0000000006b0';
update public.process_events set stage = 'pwned';
update public.item_reports set note = 'pwned' where id = '00000000-0000-4000-8000-0000000009b0';
delete from public.item_reports where id = '00000000-0000-4000-8000-0000000009b0';
delete from public.item_posts where item_id = '00000000-0000-4000-8000-0000000004b0';
delete from public.links where id = '00000000-0000-4000-8000-0000000001b0';
delete from public.categories where id = '00000000-0000-4000-8000-0000000002b0';
delete from public.lists where id = '00000000-0000-4000-8000-0000000003b0';
delete from public.items where id = '00000000-0000-4000-8000-0000000004b0';
delete from public.link_feedback where id = '00000000-0000-4000-8000-0000000005b0';
delete from public.item_photos where id = '00000000-0000-4000-8000-0000000006b0';
delete from storage.objects where name = '00000000-0000-4000-8000-00000000000b/00000000-0000-4000-8000-0000000004b0/b.jpg';
delete from public.process_events where user_id = '00000000-0000-4000-8000-00000000000b';
select throws_ok($$update public.feedback set message = 'pwned'$$, '42501', null, 'feedback: clients cannot update');
select throws_ok($$delete from public.feedback$$, '42501', null, 'feedback: clients cannot delete');

-- ---------- functions ----------
select throws_ok($$select public.delete_link('00000000-0000-4000-8000-0000000001b0')$$,
  'P0002', null, 'delete_link: B''s link_id looks like a missing link');
select throws_ok($$select public.sweep_stuck_links()$$, '42501', null, 'sweep_stuck_links: not callable by clients');

-- ---------- anon: no session, no rows ----------
reset role;
select tests.anon();
select is((select count(*)::int from public.links), 0, 'anon: sees no links');
select is((select count(*)::int from public.items), 0, 'anon: sees no items');
select is((select count(*)::int from public.link_feedback), 0, 'anon: sees no feedback');
select is((select count(*)::int from public.item_photos), 0, 'anon: sees no photos');
select is((select count(*)::int from storage.objects), 0, 'anon: sees no files');
select is((select count(*)::int from public.item_posts), 0, 'anon: sees no item_posts');
select is((select count(*)::int from public.item_reports), 0, 'anon: sees no item_reports');
select throws_ok($$insert into public.links (user_id, url, platform) values ('00000000-0000-4000-8000-00000000000b', 'https://www.instagram.com/p/X6/', 'instagram')$$,
  '42501', null, 'anon: cannot insert links');
select throws_ok($$insert into public.process_events (link_id, user_id, source, stage) values ('00000000-0000-4000-8000-0000000001b0', '00000000-0000-4000-8000-00000000000b', 'client', 'x')$$,
  '42501', null, 'anon: cannot insert events');
select throws_ok($$select public.delete_link('00000000-0000-4000-8000-0000000001b0')$$, '42501', null, 'anon: cannot call delete_link');

-- ---------- B's data survived all of the above ----------
reset role;
select is((select status::text from public.links where id = '00000000-0000-4000-8000-0000000001b0'), 'done', 'B''s link intact');
select is((select name from public.categories where id = '00000000-0000-4000-8000-0000000002b0'), 'B secret cafes', 'B''s category intact');
select is((select name from public.lists where id = '00000000-0000-4000-8000-0000000003b0'), 'B secret city', 'B''s list intact');
select is((select name || '|' || link_id from public.items where id = '00000000-0000-4000-8000-0000000004b0'),
  'B secret place|00000000-0000-4000-8000-0000000001b0', 'B''s item intact');
select is((select rating::text from public.link_feedback where id = '00000000-0000-4000-8000-0000000005b0'), 'up', 'B''s feedback intact');
select is((select alt || '|' || item_id from public.item_photos where id = '00000000-0000-4000-8000-0000000006b0'), 'B secret photo|00000000-0000-4000-8000-0000000004b0', 'B''s photo intact');
select is((select count(*)::int from storage.objects where name = '00000000-0000-4000-8000-00000000000b/00000000-0000-4000-8000-0000000004b0/b.jpg'), 1, 'B''s file intact');
select is((select stage from public.process_events where user_id = '00000000-0000-4000-8000-00000000000b'), 'final', 'B''s events intact');
select is((select count(*)::int from public.items where user_id = '00000000-0000-4000-8000-00000000000b'), 1, 'nothing was planted in B''s lists');
select is((select note from public.item_reports where id = '00000000-0000-4000-8000-0000000009b0'), 'B secret report', 'B''s item report intact');
select is((select count(*)::int from public.item_posts where item_id = '00000000-0000-4000-8000-0000000004b0'), 1, 'B''s item_posts intact');
select is((select message from public.feedback where user_id = '00000000-0000-4000-8000-00000000000b'), 'B secret feedback', 'B''s app feedback intact');
select is((select user_id from public.feedback where message = 'Love it'), '00000000-0000-4000-8000-00000000000a'::uuid, 'feedback: A''s row has A''s user_id');

-- ---------- delete_link on own link only removes A's rows ----------
select tests.login('00000000-0000-4000-8000-00000000000a');
select lives_ok($$select public.delete_link('00000000-0000-4000-8000-0000000001a0')$$, 'delete_link: A deletes own link');
reset role;
select is((select count(*)::int from public.items where user_id = '00000000-0000-4000-8000-00000000000a'), 0, 'delete_link: A''s items gone');
select is((select count(*)::int from public.categories where user_id = '00000000-0000-4000-8000-00000000000a'), 0, 'delete_link: A''s empty category gone');
select is((select count(*)::int from public.items where user_id = '00000000-0000-4000-8000-00000000000b'), 1, 'delete_link: B''s items untouched');
select is((select snapshot ->> 'name' || '|' || coalesce(item_id::text, 'null') || '|' || coalesce(link_id::text, 'null')
  from public.item_reports where id = '00000000-0000-4000-8000-0000000009a0'), 'A place|null|null', 'delete_link: A''s report keeps its snapshot');

select * from finish();
rollback;
