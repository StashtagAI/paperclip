import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, View } from 'react-native';

import { Button } from '@/components/button';
import { DeleteButton } from '@/components/delete-button';
import { ListTileGrid, type ListTileProps } from '@/components/list-tile';
import { RenameForm } from '@/components/rename-form';
import { RowLink } from '@/components/row-link';
import { Screen } from '@/components/screen';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useAsync } from '@/hooks/use-async';
import { useTheme } from '@/hooks/use-theme';
import { deleteCategory, fetchKind, NAME_LIMITS, renameCategory, type KindCategory } from '@/lib/data';
import { progressText } from '@/lib/done-progress';
import { groupByPlace } from '@/lib/places';
import { recipesLabel } from '@/lib/shopping-list';
import { useShoppingSelection } from '@/lib/shopping-selection';
import { KIND_SUBTITLES, KINDS, type Kind } from '@/lib/types';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

type GroupBy = 'type' | 'place';
type Option<T> = { value: T; label: string };
const GROUP_BY_OPTIONS: Option<GroupBy>[] = [
  { value: 'type', label: 'By type' },
  { value: 'place', label: 'By place' },
];
// v2: By place became the default, so choices saved under the old key (often just 'type') are ignored.
const groupByKey = (kind: Kind) => `kind-group-by-v2:${kind}`;
// Only kinds whose lists are tied to a place get the switch; Recipes and Do always group by type.
const PLACE_KINDS: readonly Kind[] = ['eats', 'travel'];

type ListView = 'list' | 'tiles';
const VIEW_OPTIONS: Option<ListView>[] = [
  { value: 'list', label: 'List' },
  { value: 'tiles', label: 'Tiles' },
];
// One choice for every kind (HAN-161): someone who prefers tiles wants them everywhere.
const VIEW_KEY = 'kind-list-view';

/**
 * One top-level kind: its categories, each with its lists (e.g. Eats > Restaurants > Denver), or flipped to show
 * each place with its lists (Winter Park > Bakeries, Coffee shops) (HAN-76). By place is the default; the choice is
 * remembered per kind, and only offered for Eats and Travel. The lists show as rows or as a grid of tiles (HAN-161);
 * that choice is remembered across kinds.
 */
export default function KindScreen() {
  const params = useLocalSearchParams<{ kind: string }>();
  const kind = (KINDS as readonly string[]).includes(params.kind) ? (params.kind as Kind) : null;
  const categories = useAsync(() => (kind ? fetchKind(kind) : Promise.resolve([])), [kind]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savedGroupBy, setGroupBy] = useState<GroupBy>('place');
  const [view, setView] = useState<ListView>('list');
  const canGroupByPlace = kind !== null && PLACE_KINDS.includes(kind);
  const groupBy = canGroupByPlace ? savedGroupBy : 'type';
  const typeSections = groupBy === 'type' ? categories.data : undefined;
  const places = useMemo(
    () => (groupBy === 'place' ? groupByPlace(categories.data ?? []) : []),
    [groupBy, categories.data],
  );

  useEffect(() => {
    if (!kind) return;
    AsyncStorage.getItem(groupByKey(kind))
      .then((saved) => saved === 'type' && setGroupBy('type'))
      .catch(() => {});
  }, [kind]);
  useEffect(() => {
    AsyncStorage.getItem(VIEW_KEY)
      .then((saved) => saved === 'tiles' && setView('tiles'))
      .catch(() => {});
  }, []);
  const chooseView = (value: ListView) => {
    setView(value);
    AsyncStorage.setItem(VIEW_KEY, value).catch(() => {});
  };
  /** One kind's lists as rows or tiles, per the List / Tiles switch. */
  const renderLists = (lists: (ListTileProps & { key: string })[]) =>
    view === 'tiles' ? (
      <ListTileGrid kind={kind!} tiles={lists} />
    ) : (
      lists.map(({ key, ...row }) => <RowLink key={key} {...row} />)
    );
  const chooseGroupBy = (value: GroupBy) => {
    setGroupBy(value);
    setEditingId(null);
    if (kind) AsyncStorage.setItem(groupByKey(kind), value).catch(() => {});
  };
  const picked = useShoppingSelection().ids;
  const favoriteCount = (categories.data ?? []).reduce(
    (n, c) => n + c.lists.reduce((m, l) => m + l.favoriteCount, 0),
    0,
  );

  // Pick up renames and deletions made on a list or card screen.
  const firstFocus = useRef(true);
  const { refresh } = categories;
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) firstFocus.current = false;
      else refresh();
    }, [refresh]),
  );

  // Only a pull drives the spinner: setting `refreshing` from code (the focus refresh above) shifts the
  // scroll view under the iOS large title and leaves the title hidden on return (HAN-31).
  const [pulling, setPulling] = useState(false);
  const onPull = useCallback(async () => {
    setPulling(true);
    await refresh();
    setPulling(false);
  }, [refresh]);

  if (!kind) {
    return (
      <Screen edges="none">
        <ThemedText themeColor="textSecondary">Unknown kind.</ThemedText>
      </Screen>
    );
  }

  return (
    <Screen
      edges="none"
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} />}
      footer={
        kind === 'recipes' && picked.length ? (
          <Button
            title={`Shopping list · ${recipesLabel(picked.length)}`}
            size="large"
            onPress={() => router.push('/shopping-list')}
            accessibilityHint="Opens the ingredients for the recipes you picked"
          />
        ) : null
      }>
      {categories.error ? <ThemedText themeColor="danger">{categories.error.message}</ThemedText> : null}
      {!categories.data && !categories.error ? <ActivityIndicator /> : null}
      {categories.data?.length === 0 ? (
        <ThemedText themeColor="textSecondary">
          Nothing here yet. {KIND_SUBTITLES[kind]} you stash will be sorted into lists here.
        </ThemedText>
      ) : null}
      {categories.data?.length ? (
        <RowLink
          href={{ pathname: '/favorites/[kind]', params: { kind } }}
          title="★ Favorites"
          subtitle={favoriteCount ? plural(favoriteCount, 'item') : 'Tap the star on a card to add it here'}
          accessibilityLabel={`Favorites, ${favoriteCount ? plural(favoriteCount, 'item') : 'none yet'}`}
        />
      ) : null}
      {categories.data?.length ? (
        <SegmentPicker label="Show lists as" options={VIEW_OPTIONS} value={view} onChange={chooseView} />
      ) : null}
      {canGroupByPlace && categories.data?.length ? (
        <SegmentPicker label="Group lists" options={GROUP_BY_OPTIONS} value={groupBy} onChange={chooseGroupBy} />
      ) : null}
      {places.map((place) => (
        <View key={place.key} style={styles.section}>
          <ThemedText type="smallBold" themeColor="textSecondary" accessibilityRole="header">
            {place.name.toUpperCase()}
          </ThemedText>
          {renderLists(
            place.lists.map((list) => ({
              key: list.id,
              href: { pathname: '/list/[listId]', params: { listId: list.id } },
              title: list.categoryName,
              // Show the list's own name when it adds something, e.g. "Winter Park, CO" under WINTER PARK.
              subtitle: [list.name === place.name ? null : list.name, plural(list.itemCount, 'item')]
                .filter(Boolean)
                .join(' · '),
              accessibilityLabel: `${list.categoryName} in ${list.name}, ${plural(list.itemCount, 'item')}`,
            })),
          )}
        </View>
      ))}
      {typeSections?.map((category) => (
        <View key={category.id} style={styles.section}>
          {editingId === category.id ? (
            <>
              <RenameForm
                fields={[{ key: 'name', label: 'Category', value: category.name, maxLength: NAME_LIMITS.category }]}
                onCancel={() => setEditingId(null)}
                onSave={async ({ name }) => {
                  await renameCategory(category, name);
                  await refresh();
                  setEditingId(null);
                }}
              />
              <DeleteButton
                title={`Delete ${category.name}`}
                confirmTitle={`Delete ${category.name}?`}
                confirmMessage={`This removes ${plural(category.lists.length, 'list')} and ${plural(
                  category.lists.reduce((n, l) => n + l.itemCount, 0),
                  'item',
                )}. It can’t be undone.`}
                onDelete={async () => {
                  await deleteCategory(category.id);
                  setEditingId(null);
                  await refresh();
                }}
              />
            </>
          ) : (
            <CategoryHeader category={category} onEdit={() => setEditingId(category.id)} />
          )}
          {renderLists(
            category.lists.map((list) => ({
              key: list.id,
              href: { pathname: '/list/[listId]', params: { listId: list.id } },
              title: list.name,
              subtitle: list.doneCount
                ? progressText(kind, list.doneCount, list.itemCount)
                : plural(list.itemCount, 'item'),
              progress: list.doneCount ? { done: list.doneCount, total: list.itemCount } : undefined,
            })),
          )}
        </View>
      ))}
    </Screen>
  );
}

/**
 * List / Tiles and By type / By place as radio groups; the selected option has a check mark and a thicker border,
 * not just colour.
 */
function SegmentPicker<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const theme = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segments}>
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            aria-checked={selected}
            accessibilityLabel={option.label}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [
              styles.segment,
              {
                backgroundColor: selected ? theme.backgroundSelected : theme.backgroundElement,
                borderColor: selected ? theme.tint : theme.border,
                borderWidth: selected ? 2 : StyleSheet.hairlineWidth * 2,
              },
              pressed && styles.pressed,
            ]}>
            <ThemedText type={selected ? 'smallBold' : 'small'}>
              {selected ? '✓ ' : ''}
              {option.label}
            </ThemedText>
          </Pressable>
        );
      })}
    </View>
  );
}

function CategoryHeader({ category, onEdit }: { category: KindCategory; onEdit: () => void }) {
  const theme = useTheme();
  return (
    <View style={styles.header}>
      <ThemedText type="smallBold" themeColor="textSecondary" style={styles.flex}>
        {category.name.toUpperCase()}
      </ThemedText>
      <Pressable
        onPress={onEdit}
        accessibilityRole="button"
        accessibilityLabel={`Edit ${category.name}`}
        accessibilityHint="Rename or delete this category"
        hitSlop={12}>
        <ThemedText type="smallBold" style={{ color: theme.tint }}>
          Edit
        </ThemedText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.two },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flex: { flex: 1 },
  segments: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  segment: {
    flexGrow: 1,
    flexBasis: 120,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Radius.row,
  },
  pressed: { opacity: 0.7 },
});
