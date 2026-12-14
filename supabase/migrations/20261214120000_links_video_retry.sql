-- HAN-207: "Retry analysis" re-reads a needs-more link once with the video read forced on. process-link sets this in
-- the atomic claim that starts the retry (only while it is null), so a link gets one retry. Clients can't update links
-- (init_schema revokes update), so they can't clear it; a client insert can only set it, which just uses up its own retry.
alter table public.links add column video_retry_at timestamptz;
