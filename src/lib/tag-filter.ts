/** A tag without its leading #, lower-cased, so "#Sushi" and "sushi" match. */
export function normalizeTag(tag: string): string {
  return tag.trim().replace(/^#+/, '').toLowerCase();
}

/** What a list item needs for tag filtering: its own tags and those of the post it came from (HAN-6 tags links). */
export type TaggedItem = { tags: string[]; link?: { tags: string[] } | null };

/** Every tag an item carries, normalized: the list's #tags are the union of its posts' tags, so this is the match set. */
export function itemTags(item: TaggedItem): Set<string> {
  return new Set([...item.tags, ...(item.link?.tags ?? [])].map(normalizeTag).filter(Boolean));
}

/** The items tagged `tag`, or all of them when no tag is picked. */
export function filterByTag<T extends TaggedItem>(items: T[], tag: string | null): T[] {
  if (!tag) return items;
  const want = normalizeTag(tag);
  return items.filter((i) => itemTags(i).has(want));
}

/**
 * The list's tags that match at least one item, with how many. A tag whose posts were all deleted would filter to
 * nothing, so it isn't offered. Most-shared first (ties keep the list's order); duplicates that differ only by # or
 * case collapse.
 */
export function tagCounts(listTags: string[], items: TaggedItem[]): { tag: string; count: number }[] {
  const sets = items.map(itemTags);
  const seen = new Set<string>();
  const out: { tag: string; count: number }[] = [];
  for (const raw of listTags) {
    const tag = normalizeTag(raw);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    const count = sets.filter((s) => s.has(tag)).length;
    if (count) out.push({ tag, count });
  }
  return out.sort((a, b) => b.count - a.count);
}

/** How many lines `widths` take when they wrap like a flex-wrap row `lineWidth` wide with `gap` between items. */
export function lineCount(widths: number[], lineWidth: number, gap: number): number {
  let lines = 0;
  let used = 0;
  for (const raw of widths) {
    const w = Math.min(raw, lineWidth);
    // Half a point of slack: measured widths are fractional and rounding shouldn't push a chip to the next line.
    if (lines && used + gap + w <= lineWidth + 0.5) used += gap + w;
    else {
      lines += 1;
      used = w;
    }
  }
  return lines;
}

/**
 * How many leading chips to show so they and a trailing "+N more" chip fit in `maxLines` (HAN-180), or all of them
 * when they fit without it.
 */
export function chipsThatFit(widths: number[], moreWidth: number, lineWidth: number, gap: number, maxLines: number): number {
  if (lineCount(widths, lineWidth, gap) <= maxLines) return widths.length;
  let shown = widths.length - 1;
  while (shown > 0 && lineCount([...widths.slice(0, shown), moreWidth], lineWidth, gap) > maxLines) shown -= 1;
  return shown;
}

/** What the list screen's onLayout events have measured so far: the row's width and each chip's (HAN-180). */
export type TagRowMeasure = { rowWidth: number; moreWidth: number; widths: Record<string, number> };

/**
 * The chips the list's tag row shows and how many the "+N more" chip stands for (HAN-180, HAN-192). Collapsed, they
 * stop at `maxLines`, and a picked tag that wouldn't fit moves to the front so it stays in view. Until every chip has
 * been measured none show, so the row never renders uncapped.
 */
export function tagRow<T extends { tag: string }>(
  tags: T[],
  active: string | null,
  expanded: boolean,
  m: TagRowMeasure,
  gap: number,
  maxLines: number,
): { shown: T[]; hidden: number } {
  const measured = m.rowWidth > 0 && m.moreWidth > 0 && tags.every((t) => m.widths[t.tag] != null);
  if (!measured) return { shown: expanded ? tags : [], hidden: 0 };
  const fitting = (list: T[]) => chipsThatFit(list.map((t) => m.widths[t.tag]), m.moreWidth, m.rowWidth, gap, maxLines);
  let ordered = tags;
  let fit = fitting(tags);
  const activeAt = tags.findIndex((t) => t.tag === active);
  if (activeAt >= fit) {
    ordered = [tags[activeAt], ...tags.filter((_, i) => i !== activeAt)];
    fit = fitting(ordered);
  }
  return { shown: expanded ? tags : ordered.slice(0, fit), hidden: ordered.length - fit };
}
