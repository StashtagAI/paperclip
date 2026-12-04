-- HAN-165: links_url_check still only allowed Instagram and TikTok, so saving a Pinterest link failed with
-- 'new row for relation "links" violates check constraint "links_url_check"'. Add the Pinterest hosts the client
-- filter accepts (supabase/functions/_shared/link-filter.ts): pinterest.com, a country subdomain, the listed country
-- domains, and pin.it short links. Same shape as before: https only, host followed directly by the path.
-- Strictly wider than the old rule, so every existing row still passes.
alter table public.links drop constraint links_url_check;
alter table public.links add constraint links_url_check check (
  length(url) <= 2048
  and url ~ (
    '^https://('
    || '(www\.)?instagram\.com'
    || '|(www\.|m\.|vm\.)?tiktok\.com'
    || '|pin\.it'
    || '|((www|[a-z]{2})\.)?pinterest\.(com|co\.uk|ca|de|fr|es|it|at|ch|cl|dk|ie|mx|nz|ph|pt|ru|se|jp|co\.kr|com\.au|com\.mx)'
    || ')/'
  )
);
