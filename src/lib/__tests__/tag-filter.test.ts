import { chipsThatFit, filterByTag, itemTags, lineCount, normalizeTag, tagCounts, tagRow, type TagRowMeasure } from '@/lib/tag-filter';

const sushi = { id: 'a', tags: [], link: { tags: ['sushi', 'omakase'] } };
const ramen = { id: 'b', tags: ['#Ramen'], link: { tags: ['noodles'] } };
const bare = { id: 'c', tags: [], link: null };

describe('normalizeTag', () => {
  it('drops the # and lower-cases', () => {
    expect(normalizeTag(' ##Sushi ')).toBe('sushi');
  });
});

describe('itemTags', () => {
  it('combines the item’s own tags with its source post’s', () => {
    expect([...itemTags(ramen)].sort()).toEqual(['noodles', 'ramen']);
    expect(itemTags(bare).size).toBe(0);
  });
});

describe('filterByTag', () => {
  const items = [sushi, ramen, bare];

  it('returns everything when no tag is picked', () => {
    expect(filterByTag(items, null)).toBe(items);
  });

  it('keeps items whose post or own tags match, ignoring # and case', () => {
    expect(filterByTag(items, '#SUSHI').map((i) => i.id)).toEqual(['a']);
    expect(filterByTag(items, 'ramen').map((i) => i.id)).toEqual(['b']);
    expect(filterByTag(items, 'tacos')).toEqual([]);
  });
});

describe('tagCounts', () => {
  it('counts matches, drops tags nothing carries, collapses duplicates and puts the most-shared first', () => {
    expect(tagCounts(['noodles', 'omakase', '#tacos', 'sushi', 'Sushi'], [sushi, ramen, bare, sushi])).toEqual([
      { tag: 'omakase', count: 2 },
      { tag: 'sushi', count: 2 },
      { tag: 'noodles', count: 1 },
    ]);
  });
});

describe('lineCount', () => {
  it('wraps like a flex-wrap row', () => {
    expect(lineCount([], 100, 8)).toBe(0);
    expect(lineCount([46, 46], 100, 8)).toBe(1);
    expect(lineCount([46, 47], 100, 8)).toBe(2);
    expect(lineCount([46, 46, 46], 100, 8)).toBe(2);
  });

  it('caps a chip wider than the row at one line', () => {
    expect(lineCount([300, 300], 100, 8)).toBe(2);
  });
});

describe('chipsThatFit', () => {
  it('shows every chip when they fit in the lines', () => {
    expect(chipsThatFit([40, 40, 40, 40], 30, 100, 8, 2)).toBe(4);
  });

  it('leaves room for the +N more chip on the last line', () => {
    // Two 40s per line: 40 + 8 + 40 = 88. Line 2 holds one chip and the 30-wide "+N more".
    expect(chipsThatFit([40, 40, 40, 40, 40], 30, 100, 8, 2)).toBe(3);
    expect(chipsThatFit([40, 40, 40, 40, 40], 50, 100, 8, 2)).toBe(3);
    expect(chipsThatFit([40, 40, 40, 40, 40], 60, 100, 8, 2)).toBe(2);
  });

  it('shows at least the more chip when chips are full width', () => {
    expect(chipsThatFit([100, 100, 100], 30, 100, 8, 2)).toBe(1);
    expect(chipsThatFit([100, 100, 100], 30, 100, 8, 1)).toBe(0);
  });
});

describe('tagRow', () => {
  // Eats › Denver as the user had it (HAN-192): 25 tags, which wrapped to 9 lines on a phone without the cap.
  const denver = [
    'denver', 'yelp elites', 'yelp top 50', 'sushi', 'ramen', 'japanese', 'izakaya', 'larimer square', 'late night',
    'lohi', 'cantonese', 'north denver', 'omakase', 'push carts', 'splurge', 'tasting menu', 'thai', 'thaifood',
    'yakitori', 'noodles', 'chinese', 'cocktails', 'dim sum', 'edomae', 'happy hour',
  ].map((tag, i) => ({ tag, count: 25 - i }));
  // What onLayout reports for a chip: the "#tag" text at `scale` (8pt a character at default size), 12pt padding and
  // a 1pt border each side. The row is a 393pt iPhone less the screen's 16pt padding.
  const chip = (text: string, scale = 1) => text.length * 8 * scale + 26;
  const layout = (scale = 1, tags = denver): TagRowMeasure => ({
    rowWidth: 361,
    moreWidth: chip('+25 more', scale),
    widths: Object.fromEntries(tags.map((t) => [t.tag, chip(`#${t.tag}`, scale)])),
  });
  const lines = (shown: { tag: string }[], hidden: number, m: TagRowMeasure) =>
    lineCount([...shown.map((t) => m.widths[t.tag]), ...(hidden ? [m.moreWidth] : [])], m.rowWidth, 8);

  it('caps Denver at 2 lines with +N more, at default and the largest text size', () => {
    expect(lineCount(denver.map((t) => layout().widths[t.tag]), 361, 8)).toBeGreaterThan(6);
    for (const scale of [1, 1.5, 2.5]) {
      const m = layout(scale);
      const { shown, hidden } = tagRow(denver, null, false, m, 8, 2);
      expect(shown.length).toBeGreaterThan(0);
      expect(hidden).toBe(denver.length - shown.length);
      expect(lines(shown, hidden, m)).toBeLessThanOrEqual(2);
    }
  });

  it('shows every tag when expanded, with Show less still offered', () => {
    const { shown, hidden } = tagRow(denver, null, true, layout(), 8, 2);
    expect(shown).toHaveLength(denver.length);
    expect(hidden).toBeGreaterThan(0);
  });

  it('moves a picked tag that would be hidden to the front', () => {
    const { shown } = tagRow(denver, 'happy hour', false, layout(), 8, 2);
    expect(shown[0].tag).toBe('happy hour');
  });

  it('shows nothing, never the whole list, until every chip is measured', () => {
    expect(tagRow(denver, null, false, { rowWidth: 0, moreWidth: 0, widths: {} }, 8, 2)).toEqual({ shown: [], hidden: 0 });
    // Tags that load after the first layout: the new ones aren't measured yet.
    const more = [...denver, { tag: 'brunch', count: 1 }];
    expect(tagRow(more, null, false, layout(), 8, 2).shown).toEqual([]);
    const { shown, hidden } = tagRow(more, null, false, layout(1, more), 8, 2);
    expect(shown.length + hidden).toBe(more.length);
    expect(lines(shown, hidden, layout(1, more))).toBeLessThanOrEqual(2);
  });

  it('shows a short list in full with no more chip', () => {
    const few = denver.slice(0, 3);
    expect(tagRow(few, null, false, layout(1, few), 8, 2)).toEqual({ shown: few, hidden: 0 });
  });
});
