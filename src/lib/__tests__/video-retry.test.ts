import { canRetryVideo, retriedCopy, retryOutcome, VIDEO_RETRY_REASONS } from '../video-retry';

const needsMore = (reason: string, extra: Record<string, unknown> = {}) => ({
  status: 'pending' as const,
  error: 'needs_capture',
  raw_content: { fetch: { reason, has_video: true } },
  video_retry_at: null,
  ...extra,
});

describe('canRetryVideo', () => {
  it.each(VIDEO_RETRY_REASONS)('offers it for %s', (reason) => {
    expect(canRetryVideo(needsMore(reason))).toBe(true);
  });

  it('offers it once', () => {
    expect(canRetryVideo(needsMore('no_items', { video_retry_at: '2026-12-14T00:00:00Z' }))).toBe(false);
  });

  it('offers it for older links that do not say whether there is a video', () => {
    expect(canRetryVideo(needsMore('no_items', { raw_content: { fetch: { reason: 'no_items' } } }))).toBe(true);
  });

  it.each([
    ['no video', needsMore('no_items', { raw_content: { fetch: { reason: 'no_items', has_video: false } } })],
    ['image post', needsMore('image_post')],
    ['private post', needsMore('not_available')],
    ['failed', needsMore('no_items', { status: 'failed', error: 'timeout' })],
    ['done', needsMore('no_items', { status: 'done', error: null })],
    ['no raw content', needsMore('no_items', { raw_content: null })],
  ])('not for %s', (_, link) => {
    expect(canRetryVideo(link)).toBe(false);
  });
});

describe('retryOutcome', () => {
  it('opens the card when it filed something', () => {
    expect(retryOutcome({ status: 'done', items: 3 })).toEqual({ go: 'card', message: 'Video read. Filed 3 items.' });
    expect(retryOutcome({ status: 'done', items: 1 }).message).toBe('Video read. Filed 1 item.');
    expect(retryOutcome({ status: 'done', items: 0 }).message).toBe('Video read. Your card is ready.');
  });

  it('opens the card on failure, saying why', () => {
    const out = retryOutcome({ status: 'failed', error: 'monthly_limit' });
    expect(out.go).toBe('card');
    expect(out.message).toMatch(/^Retry failed\. /);
  });

  it('stays on capture when it still needs more', () => {
    expect(retryOutcome({ status: 'needs_capture', reason: 'no_items' }).go).toBe('stay');
    expect(retryOutcome({ status: 'needs_capture', reason: 'no_video' }).message).toMatch(/video to read/);
  });

  it('says the retry was given back when the video couldn’t be read', () => {
    const out = retryOutcome({ status: 'needs_capture', reason: 'no_items', video_unread: true });
    expect(out).toEqual({ go: 'stay', message: expect.stringMatching(/retry wasn’t used/) });
  });

  it('explains a refusal', () => {
    expect(retryOutcome({ error: 'video_retry_used' })).toEqual({ go: 'stay', message: expect.stringMatching(/already been read again/) });
    expect(retryOutcome({ error: 'already_processing' }).go).toBe('card');
    expect(retryOutcome({ error: 'something_new' }).go).toBe('stay');
  });
});

describe('retriedCopy', () => {
  it('says the video was read for needs-more reasons', () => {
    expect(retriedCopy('no_items')).toMatch(/read the video again/);
    expect(retriedCopy('no_video')).toMatch(/couldn’t get this post’s video/);
    expect(retriedCopy('image_post')).toBeNull();
    expect(retriedCopy(undefined)).toBeNull();
  });

  it('offers it again when the video couldn’t be read', () => {
    expect(retriedCopy('no_items', 2)).toMatch(/retry wasn’t used/);
    expect(retriedCopy('no_items', 0)).toMatch(/read the video again/);
    expect(retriedCopy('image_post', 1)).toBeNull();
  });
});
