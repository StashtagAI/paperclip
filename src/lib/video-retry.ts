// HAN-207: "Retry analysis" on the capture screen. A needs-more link can be read once more with the video read forced on
// (speech and on-screen text). process-link enforces the once-per-link rule (supabase/functions/process-link/retry.ts);
// this only decides whether to offer the button and what to say afterwards.
import { failureReason } from '@/lib/link-outcome';
import type { LinkDetail } from '@/lib/types';

/** Same list as process-link's VIDEO_RETRY_REASONS. */
export const VIDEO_RETRY_REASONS = ['no_items', 'empty_caption', 'recipe_incomplete'];

export function canRetryVideo(link: Pick<LinkDetail, 'status' | 'error' | 'raw_content' | 'video_retry_at'>): boolean {
  const fetch = link.raw_content?.fetch;
  return (
    link.status === 'pending' &&
    link.error === 'needs_capture' &&
    !link.video_retry_at &&
    VIDEO_RETRY_REASONS.includes(fetch?.reason ?? '') &&
    // Older links don't record it; the server finds out.
    fetch?.has_video !== false
  );
}

/** process-link's reply, or { error } when it refused (4xx). */
export type RetryReply = { status?: string; reason?: string; error?: string; items?: number; video_unread?: boolean };

const UNREAD = 'We couldn’t read this post’s video, so your retry wasn’t used. Try again later, or add what the post says below.';

/**
 * Where to go and what to say. `card`: the run finished (filed or failed) and the card screen shows it. `stay`: still
 * needs more, so the capture screen stays with `message` focused next to where the button was.
 */
export function retryOutcome(reply: RetryReply): { go: 'card' | 'stay'; message: string } {
  if (reply.status === 'done') {
    const n = reply.items ?? 0;
    return { go: 'card', message: n ? `Video read. Filed ${n === 1 ? '1 item' : `${n} items`}.` : 'Video read. Your card is ready.' };
  }
  if (reply.status === 'failed') return { go: 'card', message: `Retry failed. ${failureReason(reply.error)}` };
  if (reply.status === 'needs_capture') {
    if (reply.video_unread) return { go: 'stay', message: UNREAD };
    return {
      go: 'stay',
      message:
        reply.reason === 'no_video'
          ? 'We couldn’t get this post’s video to read. Add what the post says below.'
          : 'We read the video again but still couldn’t find enough to file. Add what the post says below.',
    };
  }
  if (reply.error === 'video_retry_used') return { go: 'stay', message: 'This post’s video has already been read again. Add what the post says below.' };
  if (reply.error === 'no_video') return { go: 'stay', message: 'This post has no video to read. Add what the post says below.' };
  if (reply.error === 'already_processing') return { go: 'card', message: 'This post is already being read.' };
  return { go: 'stay', message: 'Retry analysis isn’t available for this post. Add what the post says below.' };
}

/** What the capture screen says about the post after a retry: used, or given back because the video couldn't be read. */
export function retriedCopy(reason: string | undefined, unread?: unknown): string | null {
  if (unread && reason && VIDEO_RETRY_REASONS.includes(reason)) {
    return 'We couldn’t read this post’s video last time, so your retry wasn’t used. Try Retry analysis again, or add what the post says.';
  }
  if (reason === 'no_video') return 'We couldn’t get this post’s video to read. Add what the post says.';
  if (reason && VIDEO_RETRY_REASONS.includes(reason)) {
    return 'We read the video again, both the speech and the on-screen text, and still couldn’t find enough. Add what the post says.';
  }
  return null;
}
