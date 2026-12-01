-- HAN-165: file_link names the "not sorted" list after the platform: 'Instagram' unless TikTok. Add Pinterest by patching
-- the live definition (the latest copy is in 20261124010000_shop_groups.sql) instead of restating the whole function.
do $$
declare
  v_old text := $q$case v_link.platform when 'tiktok' then 'TikTok' else 'Instagram' end$q$;
  v_new text := $q$case v_link.platform when 'tiktok' then 'TikTok' when 'pinterest' then 'Pinterest' else 'Instagram' end$q$;
  v_def text := pg_get_functiondef('public.file_link(uuid, public.list_kind, text)'::regprocedure);
begin
  if position(v_old in v_def) = 0 then
    raise exception 'file_link no longer has the expected platform -> list name expression';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;
