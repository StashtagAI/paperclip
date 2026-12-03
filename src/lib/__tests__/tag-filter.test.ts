import { chipsThatFit, filterByTag, itemTags, lineCount, normalizeTag, tagCounts } from '@/lib/tag-filter';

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
