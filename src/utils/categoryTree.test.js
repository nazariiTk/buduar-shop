import { describe, expect, it } from 'vitest';
import { getCategoryDescendantIds, HOME_FILTER_TABS } from './categoryTree';

const SAMPLE_CATEGORIES = [
  { id: 1, parent_id: null, slug: 'women' },
  { id: 2, parent_id: null, slug: 'men' },
  { id: 3, parent_id: null, slug: 'kids' },
  { id: 4, parent_id: 1, slug: 'women-lingerie' },
  { id: 11, parent_id: 2, slug: 'men-lingerie' },
  { id: 18, parent_id: 3, slug: 'kids-lingerie' },
  { id: 100, parent_id: 4, slug: 'women-bras' },
  { id: 101, parent_id: 100, slug: 'women-bras-pushup' },
  { id: 102, parent_id: 101, slug: 'women-bras-pushup-lace' },
  { id: 200, parent_id: 11, slug: 'men-boxers' },
  { id: 6, parent_id: 1, slug: 'women-swimwear' },
];

describe('getCategoryDescendantIds', () => {
  it('returns null when no target slugs are provided', () => {
    expect(getCategoryDescendantIds(SAMPLE_CATEGORIES, null)).toBeNull();
    expect(getCategoryDescendantIds(SAMPLE_CATEGORIES, undefined)).toBeNull();
    expect(getCategoryDescendantIds(SAMPLE_CATEGORIES, [])).toBeNull();
  });

  it('collects multiple gender root slugs and all descendants', () => {
    const ids = getCategoryDescendantIds(SAMPLE_CATEGORIES, [
      'women-lingerie',
      'men-lingerie',
      'kids-lingerie',
    ]);
    expect(ids.sort((a, b) => a - b)).toEqual([4, 11, 18, 100, 101, 102, 200]);
  });

  it('supports a single string slug and arbitrary nesting depth', () => {
    const ids = getCategoryDescendantIds(SAMPLE_CATEGORIES, 'women-lingerie');
    expect(ids.sort((a, b) => a - b)).toEqual([4, 100, 101, 102]);
  });

  it('returns empty array for unknown slugs or empty categories', () => {
    expect(getCategoryDescendantIds(SAMPLE_CATEGORIES, 'lingerie')).toEqual([]);
    expect(getCategoryDescendantIds([], ['women-lingerie'])).toEqual([]);
  });

  it('handles cyclic parent-child references without infinite loops', () => {
    const cyclic = [
      { id: 1, parent_id: 2, slug: 'a' },
      { id: 2, parent_id: 1, slug: 'b' },
      { id: 3, parent_id: 2, slug: 'c' },
    ];
    expect(getCategoryDescendantIds(cyclic, 'a').sort((a, b) => a - b)).toEqual([1, 2, 3]);
  });

  it('exports valid home filter tabs starting with all', () => {
    expect(HOME_FILTER_TABS[0]).toEqual({ key: 'all', name: 'Всі', slugs: null });
    expect(HOME_FILTER_TABS.find((t) => t.key === 'lingerie')?.slugs).toContain('women-lingerie');
  });
});
