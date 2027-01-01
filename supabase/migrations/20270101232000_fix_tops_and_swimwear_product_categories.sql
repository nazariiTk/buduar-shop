-- ============================================================================
-- Move misassigned tops (tank + t-shirts) and swimsuit bottoms to their
-- matching categories so Home & Catalog filters show every relevant product.
-- ============================================================================

UPDATE public.products
SET category_id = (SELECT id FROM public.categories WHERE slug = 'men-tanks' LIMIT 1)
WHERE id = 12
  AND EXISTS (SELECT 1 FROM public.categories WHERE slug = 'men-tanks');

UPDATE public.products
SET category_id = (SELECT id FROM public.categories WHERE slug = 'men-tshirts' LIMIT 1)
WHERE id IN (14, 15)
  AND EXISTS (SELECT 1 FROM public.categories WHERE slug = 'men-tshirts');

UPDATE public.products
SET category_id = (SELECT id FROM public.categories WHERE slug = 'women-swimwear' LIMIT 1)
WHERE id = 4
  AND EXISTS (SELECT 1 FROM public.categories WHERE slug = 'women-swimwear');
