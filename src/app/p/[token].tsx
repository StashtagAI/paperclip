import { router, Stack, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, type HostInstance, Linking, Platform, StyleSheet, View } from 'react-native';

import { BottomNav } from '@/components/bottom-nav';
import { Button } from '@/components/button';
import { HomeBackButton } from '@/components/home-back-button';
import { PlaceMap } from '@/components/place-map';
import { Screen } from '@/components/screen';
import { TagChip } from '@/components/tag-chip';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useAsync } from '@/hooks/use-async';
import { useTheme } from '@/hooks/use-theme';
import { announce } from '@/lib/announce';
import { useAuth } from '@/lib/auth';
import { fetchSharedPost, stashSharedPost } from '@/lib/data';
import { sharerName } from '@/lib/display-name';
import { hasCoords } from '@/lib/geo';
import { pendingSharedPost } from '@/lib/share';
import { KIND_LABELS, KINDS, PLATFORM_LABELS, type Kind, type SharedPost, type SharedPostItem } from '@/lib/types';

/** Kinds whose items are places, as on the list screen: they get a map. */
const PLACE_KINDS: readonly Kind[] = ['eats', 'travel'];

/**
 * One post a friend shared (HAN-174): stashtag://p/<token> or <web app>/p/<token>. Anyone with the link can open it,
 * signed in or out, so it sits outside the signed-in group. It's read-only until Stash it, which needs an account:
 * signed out, the token is kept across sign-in (see (app)/_layout) and this screen reopens at the category step.
 */
export default function SharedPostScreen() {
  const theme = useTheme();
  const { token, stash } = useLocalSearchParams<{ token: string; stash?: string }>();
  const { session, loading: authLoading } = useAuth();
  const userId = session?.user.id;
  // Re-read after signing in: `own` and `stashed_link_id` depend on who's asking.
  const shared = useAsync(() => fetchSharedPost(token), [token, userId]);
  const post = shared.data;
  const [choosing, setChoosing] = useState(stash === '1');
  const [busy, setBusy] = useState<Kind | null>(null);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);

  // Loading, loaded and failed are all read out; the screen changes under the screen reader each time.
  const loaded = !shared.loading;
  useEffect(() => {
    if (!loaded) return;
    if (shared.error) announce(`Couldn’t open the shared post: ${shared.error.message}`);
    else if (post) announce(`Post shared by ${sharerName(post.shared_by)}. ${itemsLabel(post.items.length)}.`);
    else announce(UNAVAILABLE);
  }, [loaded, post, shared.error]);

  const note = (text: string, error = false) => {
    setStatus({ text, error });
    announce(text);
  };

  async function startStash() {
    setStatus(null);
    if (session) return setChoosing(true);
    await pendingSharedPost.set(token);
    router.replace('/sign-in');
  }

  async function stashIn(kind: Kind) {
    setBusy(kind);
    setStatus(null);
    try {
      const result = await stashSharedPost(token, kind);
      if (result.own) {
        note('This is your own post.');
      } else if (result.already) {
        note('You already stashed this post. Nothing new was added.');
        setChoosing(false);
        await shared.refresh();
      } else {
        const first = post?.items[0];
        const where = first ? ` in ${KIND_LABELS[kind]} › ${first.category} › ${first.list}` : '';
        AccessibilityInfo.announceForAccessibility(`Stashed${where}.`);
        router.replace({ pathname: '/card/[linkId]', params: { linkId: result.link_id } });
        return;
      }
    } catch (e) {
      note(`Couldn’t stash it: ${(e as Error).message}`, true);
    }
    setBusy(null);
  }

  const footer = post ? (
    <Footer
      post={post}
      signedIn={!!session}
      choosing={choosing}
      onStash={startStash}
    />
  ) : null;

  return (
    <View style={styles.fill}>
      <Screen footer={footer} edges="none">
        {/* The root stack hides headers; this screen needs one for its back button (HAN-91). */}
        <Stack.Screen
          options={{
            headerShown: true,
            title: 'Shared post',
            headerLeft: router.canGoBack() ? undefined : () => <HomeBackButton />,
            headerBackButtonDisplayMode: 'minimal',
            headerTintColor: theme.tint,
            headerShadowVisible: false,
            headerStyle: { backgroundColor: theme.background },
            headerTitleStyle: { color: theme.text },
          }}
        />
        {shared.loading && !post ? <ActivityIndicator accessibilityLabel="Loading the shared post" /> : null}
        {shared.error ? (
          <View style={styles.gap}>
            <ThemedText themeColor="danger" accessibilityRole="alert">
              Couldn’t open the shared post: {shared.error.message}
            </ThemedText>
            <Button title="Try again" variant="secondary" onPress={shared.refresh} />
          </View>
        ) : null}
        {!shared.loading && !shared.error && !post ? <Unavailable signedIn={!!session && !authLoading} /> : null}
        {post ? (
          <PostView
            post={post}
            stepOpen={choosing && !post.own && !post.stashed_link_id}
            busy={busy}
            onChoose={stashIn}
            onCancel={() => setChoosing(false)}
          />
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
      </Screen>
      {/* Signed in, it's part of the app like any other screen, so it gets the bottom bar too. */}
      {session ? <BottomNav /> : null}
    </View>
  );
}

const UNAVAILABLE = 'This link is no longer available';

const itemsLabel = (n: number) => (n === 1 ? '1 item' : `${n} items`);

function Footer({
  post,
  signedIn,
  choosing,
  onStash,
}: {
  post: SharedPost;
  signedIn: boolean;
  choosing: boolean;
  onStash: () => void;
}) {
  if (post.own) {
    return (
      <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
        This is your post. Friends with the link see it like this.
      </ThemedText>
    );
  }
  if (post.stashed_link_id) {
    const linkId = post.stashed_link_id;
    return (
      <View style={styles.footer}>
        <ThemedText type="smallBold" themeColor="textSecondary" style={styles.center}>
          Already in your stash
        </ThemedText>
        <Button
          title="Open your copy"
          size="large"
          onPress={() => router.replace({ pathname: '/card/[linkId]', params: { linkId } })}
        />
      </View>
    );
  }
  if (choosing) return null;
  return (
    <Button
      title="Stash it"
      size="large"
      onPress={onStash}
      accessibilityHint={signedIn ? 'Choose where to save a copy' : 'Sign in or create an account to save a copy'}
      icon={(color) => (
        <SymbolView name={{ ios: 'tray.and.arrow.down', android: 'download', web: 'download' }} tintColor={color} size={20} weight="semibold" />
      )}
    />
  );
}

/** The post as it looks in your own stash, read-only: who shared it, where it's filed, the original post, map and items. */
function PostView({
  post,
  stepOpen,
  busy,
  onChoose,
  onCancel,
}: {
  post: SharedPost;
  stepOpen: boolean;
  busy: Kind | null;
  onChoose: (kind: Kind) => void;
  onCancel: () => void;
}) {
  const theme = useTheme();
  const first = post.items[0];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const pins = post.items.flatMap((item, i) =>
    PLACE_KINDS.includes(item.kind) && hasCoords(item)
      ? [{ id: String(i), name: item.name, address: item.address, lat: item.lat, lng: item.lng }]
      : [],
  );

  return (
    <>
      <View style={[styles.banner, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <SymbolView name={{ ios: 'person.crop.circle', android: 'person', web: 'person' }} tintColor={theme.textSecondary} size={28} />
        </View>
        <View style={styles.flex}>
          <ThemedText type="defaultBold">Shared by {sharerName(post.shared_by)}</ThemedText>
          {!post.own && !post.stashed_link_id ? (
            <ThemedText type="small" themeColor="textSecondary">
              Not in your stash yet. Stash it to keep a copy.
            </ThemedText>
          ) : null}
        </View>
      </View>
      {first ? (
        <ThemedText type="sectionTitle" accessibilityRole="header">
          {KIND_LABELS[first.kind]} › {first.category} › {first.list}
        </ThemedText>
      ) : null}
      {stepOpen ? (
        <CategoryStep suggested={first?.kind ?? null} busy={busy} onChoose={onChoose} onCancel={onCancel} />
      ) : null}
      <Button
        title={`Open original post on ${PLATFORM_LABELS[post.platform]}`}
        accessibilityHint={`Opens ${hostOf(post.url)} outside the app`}
        variant="secondary"
        onPress={() => Linking.openURL(post.url)}
      />
      {pins.length ? <PlaceMap pins={pins} selectedId={selectedId} onPinPress={setSelectedId} city={first?.list} /> : null}
      {post.items.length === 0 ? (
        <ThemedText themeColor="textSecondary">Nothing was filed from this post. You can still open the original.</ThemedText>
      ) : null}
      {post.items.map((item, i) => (
        <ItemCard key={`${item.name}-${i}`} item={item} selected={selectedId === String(i)} />
      ))}
    </>
  );
}

/**
 * The category step before a copy is made: which kind it goes under. The sender's kind comes first. Inline rather than
 * a sheet, so there's no focus trap; focus moves to its heading when it opens.
 */
function CategoryStep({
  suggested,
  busy,
  onChoose,
  onCancel,
}: {
  suggested: Kind | null;
  busy: Kind | null;
  onChoose: (kind: Kind) => void;
  onCancel: () => void;
}) {
  const theme = useTheme();
  const ref = useRef<HostInstance>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (Platform.OS === 'web') (node as unknown as HTMLElement).focus?.();
    else AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
  }, []);
  const kinds = suggested ? [suggested, ...KINDS.filter((k) => k !== suggested)] : [...KINDS];
  return (
    <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
      <View ref={ref} accessible tabIndex={-1} accessibilityRole="header">
        <ThemedText type="defaultBold">Choose a category</ThemedText>
      </View>
      <ThemedText type="small" themeColor="textSecondary">
        Pick where your copy goes. It’s yours: later changes by the sender won’t change it.
      </ThemedText>
      <View style={styles.kinds}>
        {kinds.map((kind) => (
          <Button
            key={kind}
            title={kind === suggested ? `${KIND_LABELS[kind]} (suggested)` : KIND_LABELS[kind]}
            accessibilityLabel={`Stash in ${KIND_LABELS[kind]}${kind === suggested ? ', suggested' : ''}`}
            variant={kind === suggested ? 'primary' : 'secondary'}
            onPress={() => onChoose(kind)}
            loading={busy === kind}
            disabled={!!busy}
            style={styles.kind}
          />
        ))}
      </View>
      <Button title="Cancel" variant="secondary" onPress={onCancel} disabled={!!busy} />
    </View>
  );
}

function ItemCard({ item, selected }: { item: SharedPostItem; selected: boolean }) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: selected ? theme.backgroundSelected : theme.backgroundElement,
          borderColor: selected ? theme.tint : theme.border,
        },
      ]}>
      <ThemedText type="defaultBold">{item.name}</ThemedText>
      {item.description ? <ThemedText type="small">{item.description}</ThemedText> : null}
      {item.address ? (
        <ThemedText type="small" themeColor="textSecondary" selectable>
          {item.address}
        </ThemedText>
      ) : null}
      {item.tags.length ? (
        <View style={styles.tags}>
          {item.tags.map((tag) => (
            <TagChip key={tag} kind={item.kind} tag={tag.replace(/^#+/, '')} />
          ))}
        </View>
      ) : null}
      {item.ingredients.length ? (
        <View style={styles.field}>
          <ThemedText type="smallBold" themeColor="textSecondary" accessibilityRole="header">
            Ingredients
          </ThemedText>
          <ThemedText type="small" selectable>
            {item.ingredients.join('\n')}
          </ThemedText>
        </View>
      ) : null}
      {item.steps.length ? (
        <View style={styles.field}>
          <ThemedText type="smallBold" themeColor="textSecondary" accessibilityRole="header">
            Steps
          </ThemedText>
          <ThemedText type="small" selectable>
            {item.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}
          </ThemedText>
        </View>
      ) : null}
    </View>
  );
}

/** One screen for a mistyped link, a link the sender turned off and a deleted post: the database can't tell them apart. */
function Unavailable({ signedIn }: { signedIn: boolean }) {
  return (
    <View style={styles.gap}>
      <ThemedText type="sectionTitle" accessibilityRole="header">
        {UNAVAILABLE}
      </ThemedText>
      <ThemedText themeColor="textSecondary">
        The person who shared it may have turned the link off or deleted the post. Ask them to send it again.
      </ThemedText>
      <Button title={signedIn ? 'Go to your stash' : 'Go to Stashtag'} variant="secondary" onPress={() => router.replace('/')} />
    </View>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1, gap: 2 },
  gap: { gap: Spacing.three, marginTop: Spacing.four },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    padding: Spacing.three,
    borderRadius: Radius.row,
    borderWidth: StyleSheet.hairlineWidth * 2,
    marginTop: Spacing.two,
  },
  card: { padding: Spacing.three, borderRadius: Radius.row, borderWidth: StyleSheet.hairlineWidth * 2, gap: Spacing.two },
  field: { gap: 2 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  kinds: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  kind: { flexGrow: 1, flexBasis: 130, paddingHorizontal: Spacing.three },
  footer: { gap: Spacing.two },
  center: { textAlign: 'center' },
});
