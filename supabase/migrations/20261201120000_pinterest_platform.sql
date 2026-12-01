-- HAN-165: Pinterest pins are a link platform. A new enum value cannot be used in the transaction that adds it, so the
-- not-sorted list name is updated in the next migration (20261201120100).
alter type public.link_platform add value if not exists 'pinterest';
