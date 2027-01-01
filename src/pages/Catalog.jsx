import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { Search, X, Filter } from 'lucide-react';
import ProductCard from '../components/ProductCard';
import FilterSidebar from '../components/FilterSidebar';
import BoudoirOrnament from '../components/BoudoirOrnament';
import { supabase } from '../lib/supabase';
import { getName, getActiveDiscountPercent } from '../utils/format';

const PAGE_SIZE = 24;

export default function Catalog() {
  const [searchParams] = useSearchParams();
  const categoryFromUrl = searchParams.get('category');
  const searchFromUrl = searchParams.get('search') || '';

  const [searchQuery, setSearchQuery] = useState(searchFromUrl);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [categoriesLoading, setCategoriesLoading] = useState(true);

  const [selectedCategory, setSelectedCategory] = useState(categoryFromUrl || null);
  const [prevCategoryFromUrl, setPrevCategoryFromUrl] = useState(categoryFromUrl);
  const [prevSearchFromUrl, setPrevSearchFromUrl] = useState(searchFromUrl);
  
  const [page, setPage] = useState(0);
  const [totalCount, setTotalCount] = useState(0);

  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const [selectedSizes, setSelectedSizes] = useState(new Set());
  const [selectedColors, setSelectedColors] = useState(new Set());
  const [selectedBrands, setSelectedBrands] = useState(new Set());
  const [priceRange, setPriceRange] = useState({ min: '', max: '' });
  const [onlyDiscounted, setOnlyDiscounted] = useState(false);

  const applyCategoryChange = (nextCategory) => {
    setSelectedCategory(nextCategory);
    setSelectedSizes(new Set());
    setSelectedColors(new Set());
    setSelectedBrands(new Set());
    setPriceRange({ min: '', max: '' });
    setPage(0);
  };

  if (categoryFromUrl !== prevCategoryFromUrl) {
    setPrevCategoryFromUrl(categoryFromUrl);
    applyCategoryChange(categoryFromUrl || null);
  }

  if (searchFromUrl !== prevSearchFromUrl) {
    setPrevSearchFromUrl(searchFromUrl);
    setSearchQuery(searchFromUrl);
    setPage(0);
  }

  // Завантажити довідники
  const [filterSizes, setFilterSizes] = useState([]);
  const [filterColors, setFilterColors] = useState([]);
  const [filterBrands, setFilterBrands] = useState([]);

  useEffect(() => {
    Promise.all([
      supabase.from('sizes').select('*').order('sort_order'),
      supabase.from('colors').select('*').order('name'),
      supabase.from('brands').select('*').order('name'),
    ]).then(([s, c, b]) => {
      if (s.error) console.error('Error loading sizes:', s.error);
      if (c.error) console.error('Error loading colors:', c.error);
      if (b.error) console.error('Error loading brands:', b.error);
      setFilterSizes(s.data || []);
      setFilterColors(c.data || []);
      setFilterBrands(b.data || []);
    }).catch((err) => {
      console.error('Error loading filter dictionaries:', err);
    });
  }, []);

  useEffect(() => {
    async function fetchCategories() {
      try {
        const { data, error } = await supabase
          .from('categories')
          .select('*')
          .order('sort_order', { ascending: true });

        if (!error && data) {
          setCategories(data);
        }
      } catch (err) {
        console.error("Error fetching categories:", err);
      } finally {
        setCategoriesLoading(false);
      }
    }
    fetchCategories();
  }, []);



  useEffect(() => {
    let cancelled = false;

    async function fetchProducts() {
      if (categoriesLoading) return; // Wait for categories to load first to build proper slugs

      setLoading(true);
      try {
        let query = supabase
          .from('products')
          .select('id, name, slug, category_id, brand_id, gender, is_active, created_at, discount_percent, discount_ends_at, product_photos(url, is_main), product_skus(article_id, is_main), brands(name, name_cyrillic)', { count: 'exact' })
          .eq('is_active', true)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);

        const safeSearch = searchQuery.replace(/[,%()\\*]/g, '').trim();
        if (safeSearch.length >= 2) {
          const qLower = safeSearch.toLowerCase();
          const matchedBrandIds = filterBrands
            .filter(b =>
              b.name?.toLowerCase().includes(qLower) ||
              b.name_cyrillic?.toLowerCase().includes(qLower)
            )
            .map(b => b.id);
          const brandClause = matchedBrandIds.length > 0
            ? `,brand_id.in.(${matchedBrandIds.join(',')})`
            : '';
          query = query.or(
            `name.ilike.%${safeSearch}%,keywords.ilike.%${safeSearch}%${brandClause}`
          );
        } else if (selectedCategory) {
          // Знаходимо всіх нащадків обраної категорії
          const allCategories = categories;
          const cat = allCategories.find(c => c.slug === selectedCategory);
          
          if (cat) {
            const children = allCategories.filter(c => c.parent_id === cat.id);
            const grandchildren = allCategories.filter(c => 
              children.some(ch => ch.id === c.parent_id)
            );
            
            const catIds = [
              cat.id,
              ...children.map(c => c.id),
              ...grandchildren.map(c => c.id)
            ];
            
            query = query.in('category_id', catIds);
          }
        }

        // Кандидати ID товарів для комбінованої фільтрації (розміри + кольори + ціна)
        let candidateProductIds = null;

        // Розміри та кольори — один комбінований запит до product_skus
        if (selectedSizes.size > 0 || selectedColors.size > 0) {
          let skuFilterQuery = supabase
            .from('product_skus')
            .select('product_id');

          if (selectedSizes.size > 0) {
            skuFilterQuery = skuFilterQuery.in('size_id', [...selectedSizes]);
          }
          if (selectedColors.size > 0) {
            skuFilterQuery = skuFilterQuery.in('color_id', [...selectedColors]);
          }

          const { data: variantData, error: variantError } = await skuFilterQuery;
          if (variantError) throw variantError;
          if (cancelled) return;

          const matchedIds = [...new Set(variantData?.map(v => v.product_id) || [])];
          if (matchedIds.length === 0) {
            setProducts([]);
            setTotalCount(0);
            setLoading(false);
            return;
          }
          candidateProductIds = matchedIds;
        }

        // Бренди — напряму в products (через brand_id)
        if (selectedBrands.size > 0) {
          query = query.in('brand_id', [...selectedBrands]);
        }

        // Тільки зі знижкою (непрострочені)
        if (onlyDiscounted) {
          const nowIso = new Date().toISOString();
          query = query
            .gt('discount_percent', 0)
            .or(`discount_ends_at.is.null,discount_ends_at.gt.${nowIso}`);
        }

        // Ціни — через product_view (без видалених записів) та product_skus
        if (priceRange.min || priceRange.max) {
          let priceQuery = supabase
            .from('product_view')
            .select('article_id')
            .eq('is_deleted', false);
          if (priceRange.min) priceQuery = priceQuery.gte('price', Number(priceRange.min));
          if (priceRange.max) priceQuery = priceQuery.lte('price', Number(priceRange.max));
          
          const { data: priceData, error: priceFilterError } = await priceQuery;
          if (priceFilterError) throw priceFilterError;
          if (cancelled) return;

          const validArticleIds = [...new Set(priceData?.map(p => p.article_id) || [])];
          
          if (validArticleIds.length === 0) {
            setProducts([]);
            setTotalCount(0);
            setLoading(false);
            return;
          }

          const { data: skuData, error: skuError } = await supabase
            .from('product_skus')
            .select('product_id')
            .in('article_id', validArticleIds);
          if (skuError) throw skuError;
          if (cancelled) return;
              
          const validProductIds = new Set(skuData?.map(s => s.product_id) || []);
          candidateProductIds = candidateProductIds === null
            ? [...validProductIds]
            : candidateProductIds.filter(id => validProductIds.has(id));

          if (candidateProductIds.length === 0) {
            setProducts([]);
            setTotalCount(0);
            setLoading(false);
            return;
          }
        }

        if (candidateProductIds !== null) {
          query = query.in('id', candidateProductIds);
        }

        const { data: catalogData, error, count } = await query;
        if (error) throw error;
        if (cancelled) return;

        if (count !== null) setTotalCount(count);

        const articleIds = catalogData.map(p => {
          const mainSku = p.product_skus?.find(s => s.is_main) || p.product_skus?.[0];
          return mainSku?.article_id;
        }).filter(Boolean);

        let priceMap = {};

        if (articleIds.length > 0) {
          const { data: priceData, error: priceError } = await supabase
            .from('product_view')
            .select('article_id, price')
            .eq('is_deleted', false)
            .in('article_id', articleIds);

          if (cancelled) return;

          if (!priceError && priceData) {
            priceMap = priceData.reduce((acc, curr) => {
              if (!acc[curr.article_id] || acc[curr.article_id] > curr.price) {
                acc[curr.article_id] = curr.price;
              }
              return acc;
            }, {});
          }
        }

        // Map prices and photos back to products
        const productsWithPrice = catalogData
          .map(p => {
            const mainSku = p.product_skus?.find(s => s.is_main) || p.product_skus?.[0];
            const mainArticleId = mainSku?.article_id;
            const mainPhoto = p.product_photos?.find(photo => photo.is_main)?.url || p.product_photos?.[0]?.url || null;

            return {
              ...p,
              price: priceMap[mainArticleId] || 0,
              main_photo_url: mainPhoto
            };
          })
          .filter(p => !onlyDiscounted || getActiveDiscountPercent(p) > 0);

        setProducts(productsWithPrice);

      } catch (err) {
        if (!cancelled) console.error("Error fetching products:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchProducts();
    return () => { cancelled = true; };
  }, [selectedCategory, categoriesLoading, categories, page, searchQuery, selectedSizes, selectedColors, selectedBrands, priceRange, onlyDiscounted, filterBrands]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <Helmet>
        <title>Каталог товарів — БУДУАР</title>
        <meta name="description" content="Великий вибір білизни, піжам, купальників та аксесуарів. Доставка по всій Україні." />
      </Helmet>
      
      <h1 className="text-3xl md:text-4xl font-serif text-text mb-2">Каталог товарів</h1>
      <BoudoirOrnament variant="divider" className="w-36 mb-6 text-border" />

      <div className="flex gap-8">
        {/* Бічна панель — десктоп */}
        <aside className="hidden lg:block w-64 flex-shrink-0">
          <FilterSidebar
            sizes={filterSizes}
            colors={filterColors}
            brands={filterBrands}
            selectedSizes={selectedSizes}
            selectedColors={selectedColors}
            selectedBrands={selectedBrands}
            priceRange={priceRange}
            onSizeToggle={(id) => {
              setSelectedSizes(prev => {
                const next = new Set(prev);
                next.has(id) ? next.delete(id) : next.add(id);
                return next;
              });
              setPage(0);
            }}
            onColorToggle={(id) => {
              setSelectedColors(prev => {
                const next = new Set(prev);
                next.has(id) ? next.delete(id) : next.add(id);
                return next;
              });
              setPage(0);
            }}
            onBrandToggle={(id) => {
              setSelectedBrands(prev => {
                const next = new Set(prev);
                next.has(id) ? next.delete(id) : next.add(id);
                return next;
              });
              setPage(0);
            }}
            onPriceChange={(val) => {
              setPriceRange(val);
              setPage(0);
            }}
            onReset={() => {
              setSelectedSizes(new Set());
              setSelectedColors(new Set());
              setSelectedBrands(new Set());
              setPriceRange({ min: '', max: '' });
              setOnlyDiscounted(false);
              setPage(0);
            }}
          />
        </aside>

        {/* Основний контент */}
        <div className="flex-1 min-w-0">
          {/* Мобільний пошук і фільтр */}
          <div className="lg:hidden mb-4 flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-light" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => { setSearchQuery(e.target.value); setPage(0); }}
                placeholder="Пошук..."
                className="w-full pl-9 pr-4 py-2 bg-surface border border-border/40 text-text placeholder:text-text-light text-sm focus:outline-none focus-visible:border-primary transition-colors"
              />
            </div>
            <button
              onClick={() => setMobileFiltersOpen(true)}
              className="flex items-center gap-2 px-4 py-2 bg-surface border border-border/40 text-text text-sm hover:border-primary focus-visible:outline-none focus-visible:border-primary transition-colors"
            >
              <Filter className="h-4 w-4 text-primary" />
              Фільтри
            </button>
          </div>

          {/* Активний фільтр + фільтр знижок */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div className="flex items-center gap-3">
              {selectedCategory && !searchQuery && (
                <>
                  <span className="text-sm font-serif tracking-wide text-text">
                    {getName(categories.find(c => c.slug === selectedCategory))}
                  </span>
                  <button
                    onClick={() => applyCategoryChange(null)}
                    className="text-xs text-text-light hover:text-primary focus-visible:outline-none focus-visible:text-primary transition-colors"
                  >
                    ✕ Скинути
                  </button>
                </>
              )}
            </div>
            <label className="inline-flex items-center gap-2 text-sm text-text cursor-pointer select-none px-3 py-1.5 bg-surface border border-border/40 hover:border-primary transition-colors">
              <input
                type="checkbox"
                checked={onlyDiscounted}
                onChange={(e) => {
                  setOnlyDiscounted(e.target.checked);
                  setPage(0);
                }}
                className="h-4 w-4 accent-primary"
              />
              <span>Тільки зі знижкою</span>
            </label>
          </div>

        {loading ? (
          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 md:gap-8">
            {[...Array(8)].map((_, i) => (
              <div key={i} className="animate-pulse bg-surface border border-border/30 overflow-hidden">
                <div className="aspect-[3/4] bg-surface-muted"></div>
                <div className="p-4 space-y-3">
                  <div className="h-5 bg-surface-muted w-3/4"></div>
                  <div className="h-4 bg-surface-muted w-1/2"></div>
                  <div className="flex justify-between items-center pt-2">
                    <div className="h-5 bg-surface-muted w-1/3"></div>
                    <div className="h-8 bg-surface-muted w-20"></div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : products.length === 0 ? (
          <div className="text-center py-12 bg-surface border border-border/30 px-6">
            {searchQuery ? (
              <>
                <p className="text-xl font-serif text-text mb-3">
                  Нічого не знайдено за запитом «{searchQuery}»
                </p>
                <p className="text-sm text-text-light mb-8">
                  Спробуйте інший запит або перегляньте категорії
                </p>
                <div className="flex flex-wrap justify-center gap-3 max-w-lg mx-auto">
                  {categories.filter(c => !c.parent_id).map(cat => (
                    <button
                      key={cat.id}
                      onClick={() => {
                        setSearchQuery('');
                        applyCategoryChange(cat.slug);
                      }}
                      className="px-4 py-2 border border-border/40 text-text text-sm hover:border-primary bg-background focus-visible:outline-none focus-visible:border-primary transition-colors"
                    >
                      {getName(cat)}
                    </button>
                  ))}
                  <button
                    onClick={() => { setSearchQuery(''); setPage(0); }}
                    className="px-5 py-2 bg-primary text-on-primary hover:bg-primary-hover text-sm font-serif tracking-wider uppercase focus-visible:outline-none transition-colors"
                  >
                    Показати всі товари
                  </button>
                </div>
              </>
            ) : (
              <h2 className="text-2xl font-serif text-text-light">
                Товарів не знайдено
              </h2>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 md:gap-8">
            {products.map(product => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        )}

        {totalCount > PAGE_SIZE && (
          <div className="flex justify-center items-center gap-2 mt-12">
            <button
              onClick={() => { setPage(p => p - 1); window.scrollTo(0, 0); }}
              disabled={page === 0}
              className="px-4 py-2 border border-border/40 bg-surface text-text text-sm font-serif tracking-wider disabled:opacity-40 disabled:pointer-events-none hover:border-primary focus-visible:outline-none focus-visible:border-primary transition-colors"
            >
              ← Назад
            </button>

            <div className="flex gap-1">
              {[...Array(Math.ceil(totalCount / PAGE_SIZE))].map((_, idx) => {
                const total = Math.ceil(totalCount / PAGE_SIZE);
                const show = idx === 0 || idx === total - 1 || Math.abs(idx - page) <= 1;
                const showDots = !show && (idx === 1 || idx === total - 2);

                if (showDots) return (
                  <span key={idx} className="px-2 py-2 text-text-light text-sm">...</span>
                );
                if (!show) return null;

                return (
                  <button
                    key={idx}
                    onClick={() => { setPage(idx); window.scrollTo(0, 0); }}
                    className={`w-9 h-9 text-sm font-serif transition-colors focus-visible:outline-none ${
                      page === idx
                        ? 'bg-primary text-on-primary border border-primary'
                        : 'bg-surface border border-border/40 text-text hover:border-primary'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            <button
              onClick={() => { setPage(p => p + 1); window.scrollTo(0, 0); }}
              disabled={page >= Math.ceil(totalCount / PAGE_SIZE) - 1}
              className="px-4 py-2 border border-border/40 bg-surface text-text text-sm font-serif tracking-wider disabled:opacity-40 disabled:pointer-events-none hover:border-primary focus-visible:outline-none focus-visible:border-primary transition-colors"
            >
              Вперед →
            </button>
          </div>
        )}

        {totalCount > 0 && (
          <p className="text-center text-sm text-text-light mt-4">
            Показано {products.length} з {totalCount} товарів
          </p>
        )}
        </div>
      </div>

      {/* Мобільний drawer з фільтрами */}
      {mobileFiltersOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-overlay"
            onClick={() => setMobileFiltersOpen(false)} />
          <div className="absolute right-0 top-0 bottom-0 w-80 bg-surface border-l border-border/40 overflow-y-auto p-6">
            <div className="flex justify-between items-center mb-6 pb-3 border-b border-border/30">
              <h3 className="font-serif text-xl text-text">Фільтри</h3>
              <button
                onClick={() => setMobileFiltersOpen(false)}
                className="text-text-light hover:text-primary focus-visible:outline-none transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <FilterSidebar
              sizes={filterSizes}
              colors={filterColors}
              brands={filterBrands}
              selectedSizes={selectedSizes}
              selectedColors={selectedColors}
              selectedBrands={selectedBrands}
              priceRange={priceRange}
              onSizeToggle={(id) => {
                setSelectedSizes(prev => {
                  const next = new Set(prev);
                  next.has(id) ? next.delete(id) : next.add(id);
                  return next;
                });
                setPage(0);
              }}
              onColorToggle={(id) => {
                setSelectedColors(prev => {
                  const next = new Set(prev);
                  next.has(id) ? next.delete(id) : next.add(id);
                  return next;
                });
                setPage(0);
              }}
              onBrandToggle={(id) => {
                setSelectedBrands(prev => {
                  const next = new Set(prev);
                  next.has(id) ? next.delete(id) : next.add(id);
                  return next;
                });
                setPage(0);
              }}
              onPriceChange={(val) => {
                setPriceRange(val);
                setPage(0);
              }}
              onReset={() => {
                setSelectedSizes(new Set());
                setSelectedColors(new Set());
                setSelectedBrands(new Set());
                setPriceRange({ min: '', max: '' });
                setOnlyDiscounted(false);
                setPage(0);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
