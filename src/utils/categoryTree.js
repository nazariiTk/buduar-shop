/**
 * Home page filter tabs mapped to real category slugs in `public.categories`.
 */
export const HOME_FILTER_TABS = [
  { key: 'all', name: 'Всі', slugs: null },
  {
    key: 'lingerie',
    name: 'Білизна',
    slugs: ['women-lingerie', 'men-lingerie', 'kids-lingerie'],
  },
  {
    key: 'tops',
    name: 'Майки та футболки',
    slugs: ['women-tops', 'men-tops', 'kids-tops'],
  },
  {
    key: 'pajamas',
    name: 'Піжами та халати',
    slugs: [
      'women-pajamas',
      'men-pajamas',
      'kids-pajamas',
      'women-homewear',
      'men-homewear',
      'kids-homewear',
    ],
  },
  {
    key: 'swimwear',
    name: 'Купальники',
    slugs: [
      'women-swimwear',
      'men-swimwear',
      'kids-swimwear',
      'women-beach',
      'men-beach',
      'kids-beach',
    ],
  },
];

/**
 * Returns a deduplicated list of category IDs matching `targetSlugs`
 * together with all descendant category IDs at arbitrary depth.
 *
 * Returns `null` when no filter is requested (`targetSlugs` is empty/null).
 * Returns `[]` when none of `targetSlugs` exist in `allCategories`.
 */
export function getCategoryDescendantIds(allCategories, targetSlugs) {
  if (!targetSlugs) return null;

  const slugList = Array.isArray(targetSlugs) ? targetSlugs : [targetSlugs];
  if (slugList.length === 0) return null;
  if (!Array.isArray(allCategories) || allCategories.length === 0) return [];

  const slugSet = new Set(slugList);
  const childrenByParent = new Map();
  const queue = [];
  const visited = new Set();

  for (const cat of allCategories) {
    if (cat.parent_id !== null && cat.parent_id !== undefined) {
      if (!childrenByParent.has(cat.parent_id)) {
        childrenByParent.set(cat.parent_id, []);
      }
      childrenByParent.get(cat.parent_id).push(cat.id);
    }

    if (slugSet.has(cat.slug) && !visited.has(cat.id)) {
      visited.add(cat.id);
      queue.push(cat.id);
    }
  }

  while (queue.length > 0) {
    const currentId = queue.shift();
    const children = childrenByParent.get(currentId);
    if (!children) continue;

    for (const childId of children) {
      if (!visited.has(childId)) {
        visited.add(childId);
        queue.push(childId);
      }
    }
  }

  return Array.from(visited);
}
