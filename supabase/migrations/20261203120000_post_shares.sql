-- HAN-174: share one stash post by link. Unlike shared lists (HAN-68), anyone holding the link can open it, signed in
-- or not; signing in is only needed to stash a copy. The link is an unguessable token, never the post's id.
--   post_shares         one row per shared post. Turning the link off deletes the row; turning it on again inserts a
--                       new row, so the old link stays dead. Deleting the post cascades.
--   get_shared_post     the public read (anon + authenticated): only what the post screen renders. Never notes,
--                       ratings, photos, done/favorite marks, other posts, list membership, email or user ids.
--   stash_shared_post   copies the post into the caller's stash under the kind they picked. The copy is independent:
--                       new links/items rows owned by the caller, so the sender's later edits don't reach it.

create table public.post_shares (
  -- 122 random bits from a v4 UUID, as 32 hex characters (same as list_shares).
  token text primary key default replace(gen_random_uuid()::text, '-', '') check (token ~ '^[0-9a-f]{32}$'),
  link_id uuid not null unique references public.links (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.post_shares enable row level security;
-- Signed-out readers only ever go through get_shared_post. Clients can't pick the token (insert grants link_id only)
-- or change a row; "turn off" is a delete and "turn on" a fresh insert.
revoke all on public.post_shares from anon, authenticated;
grant select, delete on public.post_shares to authenticated;
grant insert (link_id) on public.post_shares to authenticated;

create policy "own post shares" on public.post_shares
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.links k where k.id = link_id and k.user_id = (select auth.uid()))
  );

-- The shared post for a token, or null for a malformed, unknown or turned-off token, or a post that isn't finished.
-- `stashed_link_id` is the caller's own copy of the same post (by URL), so the screen can say it's already stashed;
-- always null signed out. security definer: the reader isn't the owner and may be signed out.
create or replace function public.get_shared_post(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'shared_by', p.display_name,
    'own', coalesce(s.user_id = (select auth.uid()), false),
    'url', k.url,
    'platform', k.platform,
    'stashed_link_id', (
      select m.id from public.links m where m.user_id = (select auth.uid()) and m.url = k.url and m.id <> k.id
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', i.name,
        'description', i.description,
        'address', i.address,
        'lat', i.lat,
        'lng', i.lng,
        'tags', i.tags,
        'kind', c.kind,
        'category', c.name,
        'list', l.name,
        'ingredients', coalesce(k.raw_content->'recipe_details'->i.name->'ingredients', '[]'::jsonb),
        'steps', coalesce(k.raw_content->'recipe_details'->i.name->'steps', '[]'::jsonb)
      ) order by i.created_at, i.name)
      from public.items i
      join public.lists l on l.id = i.list_id
      join public.categories c on c.id = l.category_id
      where i.link_id = k.id and i.user_id = s.user_id
    ), '[]'::jsonb)
  )
  from public.post_shares s
  join public.links k on k.id = s.link_id and k.user_id = s.user_id
  left join public.profiles p on p.user_id = s.user_id
  where p_token ~ '^[0-9a-f]{32}$' and s.token = p_token and k.status = 'done';
$$;

revoke execute on function public.get_shared_post(text) from public;
grant execute on function public.get_shared_post(text) to anon, authenticated;

-- Copies a shared post into the caller's stash. Each item goes to a category and list with the sender's names under
-- p_kind (matched case-insensitively, as process-link does); an item whose name the list already has is skipped and
-- listed in already_listed, as process-link does. The caller gets their own 'done' link for the post URL.
-- Returns {link_id, list_id, added, own, already}:
--   own      the caller shared it: nothing copied, link_id is theirs.
--   already  the caller already has a stash for this post URL (shared or not): nothing copied, link_id is that stash.
-- security definer to read the sender's rows; every write is pinned to auth.uid().
create or replace function public.stash_shared_post(p_token text, p_kind public.list_kind) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  src public.links;
  dst_link uuid;
  first_list uuid;
  cat_id uuid;
  dst_list uuid;
  added int := 0;
  n int;
  skipped text[] := '{}';
  it record;
begin
  if uid is null then
    raise exception 'sign in to stash a shared post' using errcode = '42501';
  end if;
  if p_kind is null then
    raise exception 'choose a category' using errcode = '22023';
  end if;

  select k.* into src from public.post_shares s join public.links k on k.id = s.link_id and k.user_id = s.user_id
    where p_token ~ '^[0-9a-f]{32}$' and s.token = p_token and k.status = 'done';
  if not found then
    raise exception 'shared post not found' using errcode = 'P0002';
  end if;
  if src.user_id = uid then
    return jsonb_build_object('link_id', src.id, 'list_id', null, 'added', 0, 'own', true, 'already', false);
  end if;

  -- One stash per post URL (links is unique on user_id, url). A double tap loses the race here, not with an error.
  insert into public.links (user_id, url, platform, status, tags, raw_content, processed_at)
    values (uid, src.url, src.platform, 'done', src.tags, jsonb_build_object('source', 'shared_post'), now())
    on conflict (user_id, url) do nothing
    returning id into dst_link;
  if dst_link is null then
    select id into dst_link from public.links where user_id = uid and url = src.url;
    return jsonb_build_object('link_id', dst_link, 'list_id', null, 'added', 0, 'own', false, 'already', true);
  end if;

  for it in
    select i.*, c.name as cat_name, l.name as list_name, l.tags as list_tags
    from public.items i
    join public.lists l on l.id = i.list_id
    join public.categories c on c.id = l.category_id
    where i.link_id = src.id and i.user_id = src.user_id
    order by i.created_at, i.name
  loop
    select id into cat_id from public.categories
      where user_id = uid and kind = p_kind and lower(name) = lower(it.cat_name)
      order by created_at limit 1;
    if cat_id is null then
      insert into public.categories (user_id, kind, name) values (uid, p_kind, it.cat_name) returning id into cat_id;
    end if;
    select id into dst_list from public.lists
      where user_id = uid and category_id = cat_id and lower(name) = lower(it.list_name)
      order by created_at limit 1;
    if dst_list is null then
      insert into public.lists (user_id, category_id, name, tags)
        values (uid, cat_id, it.list_name, it.list_tags) returning id into dst_list;
    end if;
    first_list := coalesce(first_list, dst_list);

    if exists (select 1 from public.items where list_id = dst_list and lower(name) = lower(it.name)) then
      skipped := skipped || it.name;
      continue;
    end if;
    -- Only what the post said: the sender's note, rating, photos and done/favorite marks stay with them.
    insert into public.items (user_id, list_id, link_id, name, description, address, lat, lng, tags)
      values (uid, dst_list, dst_link, it.name, it.description, it.address, it.lat, it.lng, it.tags)
      on conflict (list_id, name) do nothing;
    get diagnostics n = row_count;
    added := added + n;
  end loop;

  insert into public.item_posts (item_id, link_id, user_id)
    select id, link_id, user_id from public.items where link_id = dst_link
    on conflict do nothing;

  -- What the card and recipe screens read, for the copied items only. The caption, OCR and transcript aren't copied:
  -- they can hold text the sender captured on their phone.
  update public.links set raw_content = raw_content || jsonb_strip_nulls(jsonb_build_object(
    'list_id', first_list,
    'already_listed', to_jsonb(skipped),
    'recipe_details', (
      select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(src.raw_content->'recipe_details', '{}'::jsonb)) e
      where jsonb_typeof(src.raw_content->'recipe_details') = 'object'
        and exists (select 1 from public.items i where i.link_id = dst_link and i.name = e.key)
    ),
    'item_sources', (
      select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(src.raw_content->'item_sources', '{}'::jsonb)) e
      where jsonb_typeof(src.raw_content->'item_sources') = 'object'
        and exists (select 1 from public.items i where i.link_id = dst_link and i.name = e.key)
    )
  )) where id = dst_link;

  return jsonb_build_object('link_id', dst_link, 'list_id', first_list, 'added', added, 'own', false, 'already', false);
end $$;

revoke execute on function public.stash_shared_post(text, public.list_kind) from public, anon;
grant execute on function public.stash_shared_post(text, public.list_kind) to authenticated;
