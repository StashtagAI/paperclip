-- HAN-165: links_url_check accepts Instagram, TikTok and Pinterest links and nothing else. Rolls back.
begin;
-- Evaluate the live constraint expression against each sample without needing a user row.
do $$
declare
  def text := (select pg_get_constraintdef(oid) from pg_constraint where conname = 'links_url_check' and conrelid = 'public.links'::regclass);
  u text; r boolean;
begin
  for u in select unnest(array[
    'https://www.instagram.com/p/A1/', 'https://vm.tiktok.com/ZM1/', 'https://pin.it/5efe7j20o',
    'https://www.pinterest.com/pin/553450241712347294/', 'https://uk.pinterest.com/pin/90846117478561749/',
    'https://pinterest.com.au/pin/1/', 'https://pinterest.co.uk/pin/1/']) loop
    execute 'select ' || replace(regexp_replace(def, '^CHECK ', ''), 'url', quote_literal(u)) into r;
    assert r, 'should accept ' || u;
  end loop;
  for u in select unnest(array[
    'http://pin.it/abc', 'https://pin.it.evil.com/abc', 'https://evilpin.it/abc', 'https://pin.it@evil.com/abc',
    'https://pinterest.xyz/pin/1/', 'https://notpinterest.com/pin/1/', 'https://www.pinterest.com.evil.com/pin/1/',
    'https://pin.it:8443/abc', 'https://example.com/']) loop
    execute 'select ' || replace(regexp_replace(def, '^CHECK ', ''), 'url', quote_literal(u)) into r;
    assert not r, 'should reject ' || u;
  end loop;
end $$;
rollback;
