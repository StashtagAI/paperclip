/** What expo-updates knows about the JavaScript the app is running. */
export type RunningUpdate = {
  isEnabled: boolean;
  isEmbeddedLaunch: boolean;
  updateId: string | null;
  createdAt: Date | null;
  channel: string | null;
};

/**
 * Which code the app is running, for the Profile footer (HAN-192): the code built into the app or an `eas update`,
 * when it was made (UTC), and the channel. Lets us tell from a screenshot whether a fix has reached a phone. Null in
 * development, on web and when updates are off, where there's nothing to tell.
 */
export function runningCode(u: RunningUpdate): string | null {
  if (!u.isEnabled || !u.updateId) return null;
  const when = u.createdAt ? ` from ${u.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC` : '';
  const what = u.isEmbeddedLaunch ? 'Built-in code' : `Update ${u.updateId.slice(0, 8)}`;
  return `${what}${when}${u.channel ? ` · ${u.channel}` : ''}`;
}
