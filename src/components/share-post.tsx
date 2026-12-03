import * as Clipboard from 'expo-clipboard';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/button';
import { DisplayNameForm } from '@/components/display-name-form';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useAsync } from '@/hooks/use-async';
import { useTheme } from '@/hooks/use-theme';
import { announce } from '@/lib/announce';
import { confirmDestructive } from '@/lib/confirm';
import { fetchDisplayName, fetchPostShare, sharePost, stopSharingPost } from '@/lib/data';
import { openShareSheet, postShareMessage, postShareUrl } from '@/lib/share';

/**
 * Turns the post's link on (or reuses it) and opens the share sheet with it (HAN-174). Resolves to a sentence saying
 * what happened, for the caller to show and announce; null when the sheet was dismissed.
 */
export async function sendPostLink(linkId: string, title: string | null): Promise<string | null> {
  const token = await sharePost(linkId);
  const outcome = await openShareSheet(postShareMessage(title, postShareUrl(token)), title ?? 'Shared post');
  if (outcome === 'copied') return 'Link copied. Anyone with it can see this post.';
  if (outcome === 'shared') return 'Link sent.';
  return null;
}

/**
 * Sharing on a post's card (HAN-174): send its link, copy it, or turn it off. Anyone with the link sees the post's
 * items and the original post, never your notes, ratings or photos. Turning it off kills the link; turning it on again
 * makes a new one.
 */
export function SharePostPanel({ linkId, title }: { linkId: string; title: string | null }) {
  const theme = useTheme();
  const share = useAsync(async () => {
    const [token, name] = await Promise.all([fetchPostShare(linkId), fetchDisplayName()]);
    return { token, name };
  }, [linkId]);
  const token = share.data?.token ?? null;
  const [busy, setBusy] = useState<'send' | 'copy' | 'stop' | null>(null);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);

  const note = (text: string, error = false) => {
    setStatus({ text, error });
    announce(text);
  };

  async function send() {
    setBusy('send');
    setStatus(null);
    try {
      const message = await sendPostLink(linkId, title);
      if (message) note(message);
    } catch (e) {
      note(`Couldn’t share: ${(e as Error).message}`, true);
    } finally {
      setBusy(null);
      share.refresh();
    }
  }

  async function copy() {
    if (!token) return;
    setBusy('copy');
    try {
      await Clipboard.setStringAsync(postShareUrl(token));
      note('Link copied.');
    } catch (e) {
      note(`Couldn’t copy: ${(e as Error).message}`, true);
    } finally {
      setBusy(null);
    }
  }

  async function stop() {
    const ok = await confirmDestructive(
      'Turn off this link?',
      'Anyone who has it will see “This link is no longer available”. Sharing again makes a new link.',
      'Turn off',
    );
    if (!ok) return;
    setBusy('stop');
    try {
      await stopSharingPost(linkId);
      note('Link turned off. It no longer opens.');
      await share.refresh();
    } catch (e) {
      note(`Couldn’t turn off the link: ${(e as Error).message}`, true);
    } finally {
      setBusy(null);
    }
  }

  if (!share.data) return null;
  const shareIcon = (color: string) => (
    <SymbolView name={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }} tintColor={color} size={20} weight="semibold" />
  );

  return (
    <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
      <ThemedText type="defaultBold" accessibilityRole="header">
        Share this post
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {token
          ? 'The link is on. Anyone with it can see this post and stash a copy. They never see your notes, ratings or photos.'
          : 'Send a link to this post. Anyone with it can see it and stash a copy, without your notes, ratings or photos.'}
      </ThemedText>
      <Button
        title={token ? 'Send link' : 'Share post'}
        icon={shareIcon}
        onPress={send}
        loading={busy === 'send'}
        disabled={!!busy}
        accessibilityHint="Opens the share sheet with a link to this post"
      />
      {token ? (
        <View style={styles.row}>
          <Button title="Copy link" variant="secondary" onPress={copy} loading={busy === 'copy'} disabled={!!busy} style={styles.flex} />
          <Button title="Turn off link" variant="secondary" onPress={stop} loading={busy === 'stop'} disabled={!!busy} style={styles.flex} />
        </View>
      ) : null}
      {token && !share.data.name ? (
        <View style={styles.name}>
          <ThemedText type="small" themeColor="textSecondary">
            Add your name so friends see who shared it. Until then it says “Shared by A friend”.
          </ThemedText>
          <DisplayNameForm name={null} onSaved={() => share.refresh()} />
        </View>
      ) : null}
      {status ? (
        <ThemedText
          type="small"
          themeColor={status.error ? 'danger' : 'textSecondary'}
          accessibilityLiveRegion="polite"
          accessibilityRole={status.error ? 'alert' : undefined}>
          {status.text}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: Spacing.three, borderRadius: Radius.row, borderWidth: StyleSheet.hairlineWidth * 2, gap: Spacing.two },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  flex: { flexGrow: 1, flexBasis: 140, paddingHorizontal: Spacing.three },
  name: { gap: Spacing.two },
});
