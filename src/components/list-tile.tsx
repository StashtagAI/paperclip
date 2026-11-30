import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { KindIcon } from '@/components/kind-icon';
import { ProgressBar } from '@/components/progress-bar';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useKindColors, useTheme } from '@/hooks/use-theme';
import type { Kind } from '@/lib/types';

export type ListTileProps = {
  href: Href;
  title: string;
  subtitle?: string;
  /** Draws a done bar under the subtitle; the subtitle must say the same in words (HAN-41). */
  progress?: { done: number; total: number };
  /** Defaults to the title and subtitle as shown. */
  accessibilityLabel?: string;
};

/**
 * Text-size-adjusted window widths for the tile grid (HAN-161): three a row on an iPad or a desktop browser, four on a
 * wide one. Below ONE_COLUMN_WIDTH (a phone at the largest accessibility text sizes) the tiles stack, so long list
 * names wrap on word breaks instead of mid-word.
 */
const ONE_COLUMN_WIDTH = 240;
const THREE_COLUMN_WIDTH = 700;
const FOUR_COLUMN_WIDTH = 1000;

export function useTileColumns() {
  const { width, fontScale } = useWindowDimensions();
  const scaled = width / fontScale;
  if (scaled >= FOUR_COLUMN_WIDTH) return 4;
  if (scaled >= THREE_COLUMN_WIDTH) return 3;
  return scaled < ONE_COLUMN_WIDTH ? 1 : 2;
}

/** Lists as tiles, two a row on a phone; the Tiles view of a kind's lists (HAN-161). */
export function ListTileGrid({ kind, tiles }: { kind: Kind; tiles: (ListTileProps & { key: string })[] }) {
  const columns = useTileColumns();
  const rows: (typeof tiles)[] = [];
  for (let i = 0; i < tiles.length; i += columns) rows.push(tiles.slice(i, i + columns));
  return (
    <View style={styles.grid}>
      {rows.map((row) => (
        <View key={row.map((t) => t.key).join()} style={styles.gridRow}>
          {row.map(({ key, ...tile }) => (
            <ListTile key={key} kind={kind} {...tile} />
          ))}
          {/* Keep a short last row's tiles the same width as the rest. */}
          {Array.from({ length: columns - row.length }, (_, i) => (
            <View key={`spacer-${i}`} style={styles.spacer} />
          ))}
        </View>
      ))}
    </View>
  );
}

function ListTile({ kind, href, title, subtitle, progress, accessibilityLabel }: ListTileProps & { kind: Kind }) {
  const theme = useTheme();
  const { color, onColor } = useKindColors()[kind];
  return (
    <Pressable
      onPress={() => router.push(href)}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        styles.tile,
        { backgroundColor: theme.backgroundElement, borderColor: theme.border },
        pressed && styles.pressed,
      ]}>
      {/* No cover photos are loaded with the lists, so the kind's icon stands in; it adds nothing to the name. */}
      <View
        style={[styles.badge, { backgroundColor: color }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        aria-hidden>
        <KindIcon kind={kind} color={onColor} size={22} />
      </View>
      <View style={styles.text}>
        <ThemedText type="defaultBold">{title}</ThemedText>
        {subtitle ? (
          <ThemedText type="small" themeColor="textSecondary">
            {subtitle}
          </ThemedText>
        ) : null}
        {progress ? <ProgressBar done={progress.done} total={progress.total} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  grid: { gap: Spacing.two },
  gridRow: { flexDirection: 'row', gap: Spacing.two },
  spacer: { flex: 1 },
  tile: {
    flex: 1,
    minHeight: 120,
    padding: Spacing.three,
    borderRadius: Radius.tile,
    borderWidth: StyleSheet.hairlineWidth * 2,
    gap: Spacing.three,
    justifyContent: 'space-between',
  },
  badge: {
    width: 40,
    height: 40,
    borderRadius: Radius.row / 2 + 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { gap: Spacing.one },
  pressed: { opacity: 0.7 },
});
