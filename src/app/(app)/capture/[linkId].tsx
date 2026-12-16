import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Linking, Platform, StyleSheet, View } from 'react-native';

import { Button } from '@/components/button';
import { FocusNote } from '@/components/focus-note';
import { Screen } from '@/components/screen';
import { TextField } from '@/components/text-field';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useAsync } from '@/hooks/use-async';
import { useTheme } from '@/hooks/use-theme';
import { hasText, needsVisionRead, SOURCE_LABELS, toCaptured, type Segment } from '@/lib/capture/draft';
import { recognizeText } from '@/lib/capture/ocr';
import { readPostImage } from '@/lib/capture/post-images';
import { recordingText, recordingTranscript } from '@/lib/capture/recording';
import { downloadModel, isModelDownloaded, MODEL_LABEL } from '@/lib/capture/transcribe';
import { buildCard, fetchLink, retryAnalysis } from '@/lib/data';
import { dedupeLines } from '@/lib/capture/lines';
import { shortUrl } from '@/lib/link-summary';
import { PLATFORM_LABELS, type Captured } from '@/lib/types';
import { canRetryVideo, retriedCopy, retryOutcome } from '@/lib/video-retry';

const native = Platform.OS !== 'web';
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

const FETCH_COPY: Record<string, string> = {
  no_items: 'The caption doesn’t name any places, recipes or things to do. Add what the video says.',
  recipe_incomplete: 'We found the recipe but not its ingredients or steps, even after reading the video. Add what the video says.',
  empty_caption: 'This post has no caption we could read. Add what the post says.',
  not_available: 'We couldn’t open this post (it may be private). Add what the post says.',
  timeout: 'Reading the post took too long. Add what the post says.',
  image_unreadable: 'We couldn’t read the text in this post’s pictures. Add screenshots of them, or paste the caption.',
};

/**
 * Capture: the fallback when process-link couldn't read a usable caption from the link (HAN-18), or a re-capture.
 * The user adds what the post says; any fetched caption is pre-filled. Screenshots and recordings are read on the
 * device (OCR, frame OCR, whisper.rn); only the resulting text is sent.
 */
export default function CaptureScreen() {
  const { linkId } = useLocalSearchParams<{ linkId: string }>();
  const link = useAsync(() => fetchLink(linkId), [linkId]);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  // Retry analysis (HAN-207): the run in flight, then what came of it (focused where the button was).
  const [retrying, setRetrying] = useState(false);
  const [retryNote, setRetryNote] = useState<string | null>(null);
  const nextId = useRef(0);

  const add = (segment: Omit<Segment, 'id'>) => {
    const id = String(nextId.current++);
    setSegments((s) => [...s, { ...segment, id }]);
    return id;
  };
  const update = (id: string, patch: Partial<Segment>) =>
    setSegments((s) => s.map((seg) => (seg.id === id ? { ...seg, ...patch } : seg)));
  const remove = (id: string) => setSegments((s) => s.filter((seg) => seg.id !== id));

  // Pre-fill the caption process-link fetched (it named nothing on its own, but helps alongside a transcript).
  const fetched = link.data?.raw_content?.caption_source === 'fetched' ? link.data.raw_content.caption : null;
  const prefilled = useRef(false);
  useEffect(() => {
    if (!fetched || prefilled.current) return;
    prefilled.current = true;
    add({ source: 'fetched_caption', label: 'Read from the link', status: 'ready', text: fetched });
  }, [fetched]);
  const fetchReason = link.data?.error === 'needs_capture' ? link.data.raw_content?.fetch?.reason : undefined;
  const fetchCopy = link.data?.raw_content?.fetch?.retry_video ? retriedCopy(fetchReason, link.data.raw_content.fetch.video_unread?.length) : fetchReason && FETCH_COPY[fetchReason];
  const offerRetry = !!link.data && canRetryVideo(link.data) && !retryNote;

  // HAN-126: an image post's list is in its pictures. Read them on this phone first (free); if that gets too little text,
  // process-link reads the same pictures with vision. Either way the card is built without more taps.
  const postImages = link.data?.error === 'needs_capture' && fetchReason === 'image_post' ? link.data.raw_content?.fetch?.images : undefined;
  const readingImages = useRef(false);
  useEffect(() => {
    if (!postImages?.length || readingImages.current) return;
    readingImages.current = true;
    const caption = fetched ?? undefined;
    const say = (m: string) => {
      setBusy(m);
      AccessibilityInfo.announceForAccessibility(m);
    };
    say(`Reading ${postImages.length === 1 ? 'the picture' : `${postImages.length} pictures`} in this post…`);
    (async () => {
      const texts = await Promise.all(
        postImages.map((url, i) =>
          native ? readPostImage(url, i).catch(() => '') : Promise.resolve(''),
        ),
      );
      const ocr = dedupeLines(texts).join('\n');
      setBusy(null);
      const body: Captured = needsVisionRead(ocr)
        ? { ...(caption ? { caption } : {}), ...(ocr ? { ocr } : {}), read_images: true }
        : { ...(caption ? { caption } : {}), ocr };
      AccessibilityInfo.announceForAccessibility('Building your card');
      buildCard(linkId, body).catch((e: Error) => console.warn('[process-link]', e.message));
      router.replace({ pathname: '/card/[linkId]', params: { linkId, sent: '1' } });
    })();
  }, [postImages, fetched, linkId]);

  async function addScreenshots() {
    setError(null);
    // The system photo picker lists newest first; badges number the picks so the caption reads in order.
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: 'images',
      allowsMultipleSelection: true,
      orderedSelection: true,
      selectionLimit: 10,
      quality: 1,
    });
    if (picked.canceled) return;
    const total = picked.assets.length;
    await Promise.all(
      picked.assets.map(async (asset, i) => {
        const started = Date.now();
        const id = add({ source: 'screenshot', label: `Screenshot ${i + 1} of ${total}`, status: 'working', text: '' });
        try {
          const text = await recognizeText(asset.uri);
          update(id, { status: 'ready', text, note: `Read in ${seconds(Date.now() - started)}` });
        } catch (e) {
          update(id, { status: 'failed', note: (e as Error).message });
        }
      }),
    );
  }

  async function addRecording() {
    setError(null);
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'videos', quality: 1 });
    if (picked.canceled) return;
    const { uri, duration } = picked.assets[0];

    const textId = add({ source: 'recording_text', label: 'Screen recording', status: 'working', text: '' });
    const audioId = add({ source: 'recording_audio', label: 'Screen recording', status: 'working', text: '' });
    await Promise.all([
      recordingText(uri, duration)
        .then(({ lines, frames, ms }) =>
          update(textId, {
            status: 'ready',
            text: lines.join('\n'),
            note: `${frames} frames read in ${seconds(ms)}, ${lines.length} unique lines`,
          }),
        )
        .catch((e: Error) => update(textId, { status: 'failed', note: e.message })),
      transcribe(audioId, uri),
    ]);
  }

  async function transcribe(id: string, uri: string) {
    try {
      if (!isModelDownloaded()) {
        setBusy(`Downloading ${MODEL_LABEL}…`);
        await downloadModel((f) => setBusy(`Downloading ${MODEL_LABEL}… ${Math.round(f * 100)}%`));
        setBusy(null);
      }
      update(id, { note: 'Transcribing on this phone…' });
      const out = await recordingTranscript(uri);
      if (!out) return update(id, { status: 'failed', note: 'This recording has no sound.' });
      update(id, {
        status: 'ready',
        text: out.text,
        note: `Audio extracted in ${seconds(out.extractMs)}, transcribed in ${seconds(out.transcribeMs)}`,
      });
    } catch (e) {
      setBusy(null);
      update(id, { status: 'failed', note: (e as Error).message });
    }
  }

  async function pasteCaption() {
    setError(null);
    const text = (await Clipboard.getStringAsync()).trim();
    if (!text) return setError('The clipboard is empty. In Instagram or TikTok, copy the caption first.');
    add({ source: 'caption', label: 'From the clipboard', status: 'ready', text });
  }

  const captured = toCaptured(segments);
  const working = segments.some((s) => s.status === 'working');

  async function onRetry() {
    setError(null);
    setRetrying(true);
    AccessibilityInfo.announceForAccessibility('Retrying analysis. Reading the video…');
    try {
      const out = retryOutcome(await retryAnalysis(linkId));
      AccessibilityInfo.announceForAccessibility(out.message);
      if (out.go === 'card') return router.replace({ pathname: '/card/[linkId]', params: { linkId } });
      setRetryNote(out.message);
      link.refresh();
    } catch (e) {
      console.warn('[process-link]', (e as Error).message);
      const m = 'Couldn’t reach the server to retry. Check your connection and try again.';
      setError(m);
      AccessibilityInfo.announceForAccessibility(m);
    } finally {
      setRetrying(false);
    }
  }

  function onBuild() {
    setBuilding(true);
    // Don't wait for the run (extraction + lookups can take a while): the review screen follows it live. If the call
    // fails before the function claims the link, the link stays "pending" and review offers to capture again.
    buildCard(linkId, captured).catch((e: Error) => console.warn('[process-link]', e.message));
    router.replace({ pathname: '/card/[linkId]', params: { linkId, sent: '1' } });
  }

  return (
    <Screen
      edges="none"
      footer={
        <Button
          title="Build card"
          size="large"
          onPress={onBuild}
          loading={building}
          disabled={working || retrying || !hasText(captured)}
        />
      }>
      <Stack.Screen options={{ title: 'Add what the post says' }} />
      {link.data ? (
        <View style={styles.source}>
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={2} selectable>
            {PLATFORM_LABELS[link.data.platform]} · {shortUrl(link.data.url)}
          </ThemedText>
          <Button
            title={`Open in ${PLATFORM_LABELS[link.data.platform]}`}
            variant="secondary"
            onPress={() => Linking.openURL(link.data!.url)}
          />
        </View>
      ) : null}
      {fetchCopy ? <ThemedText>{fetchCopy}</ThemedText> : null}
      {offerRetry ? (
        <View style={styles.actions}>
          <ThemedText themeColor="textSecondary">
            Or we can try once more: we’ll listen to the video and read the text on screen. You can do this once for each post.
          </ThemedText>
          <Button
            title="Retry analysis"
            variant="secondary"
            accessibilityHint="Reads the video’s speech and on-screen text. Once per post."
            loading={retrying}
            onPress={onRetry}
          />
          {retrying ? (
            <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">
              Reading the video… This can take a minute or two.
            </ThemedText>
          ) : null}
        </View>
      ) : null}
      {retryNote ? <FocusNote message={retryNote} /> : null}
      <ThemedText themeColor="textSecondary">
        {native
          ? 'Add screenshots of the expanded caption, a screen recording of the reel, or paste the caption. One is enough; more helps. Pictures and video stay on this phone, only the text is sent.'
          : 'Paste the caption or upload screenshots of it. Screenshots are read in your browser; only the text is sent.'}
      </ThemedText>

      <View style={styles.actions}>
        <Button title={native ? 'Add screenshots' : 'Upload screenshots'} variant="secondary" onPress={addScreenshots} />
        {native ? <Button title="Add screen recording" variant="secondary" onPress={addRecording} /> : null}
        <Button title="Paste caption" variant="secondary" onPress={pasteCaption} />
      </View>
      {busy ? (
        <ThemedText type="small" themeColor="textSecondary">
          {busy}
        </ThemedText>
      ) : null}
      {error ? (
        <ThemedText type="small" themeColor="danger" accessibilityRole="alert">
          {error}
        </ThemedText>
      ) : null}

      {segments.map((segment) => (
        <SegmentCard
          key={segment.id}
          segment={segment}
          onChange={(text) => update(segment.id, { text })}
          onRemove={() => remove(segment.id)}
        />
      ))}
    </Screen>
  );
}

/** One captured source; the text is editable so OCR/transcription mistakes can be fixed before sending. */
function SegmentCard({ segment, onChange, onRemove }: { segment: Segment; onChange: (text: string) => void; onRemove: () => void }) {
  const theme = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
      <View style={styles.cardHeader}>
        <ThemedText type="smallBold" style={styles.flex}>
          {SOURCE_LABELS[segment.source]} · {segment.label}
        </ThemedText>
        {segment.status === 'working' ? <ActivityIndicator /> : null}
        <ThemedText type="smallBold" themeColor="tint" onPress={onRemove} accessibilityRole="button">
          Remove
        </ThemedText>
      </View>
      {segment.note ? (
        <ThemedText type="small" themeColor={segment.status === 'failed' ? 'danger' : 'textSecondary'}>
          {segment.note}
        </ThemedText>
      ) : null}
      {segment.status === 'ready' ? (
        <TextField
          value={segment.text}
          onChangeText={onChange}
          multiline
          style={styles.text}
          accessibilityLabel={`${SOURCE_LABELS[segment.source]} text`}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { gap: Spacing.two },
  source: { gap: Spacing.two },
  card: { padding: Spacing.three, borderRadius: Radius.row, borderWidth: StyleSheet.hairlineWidth * 2, gap: Spacing.two },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flex: { flex: 1 },
  text: { minHeight: 96, maxHeight: 240, paddingVertical: Spacing.two, textAlignVertical: 'top' },
});
