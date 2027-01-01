import { useState, useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ChevronLeft, ChevronRight, MapPin, Check } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useCartStore } from '../store/useCartStore';
import {
  getName,
  formatPrice,
  getActiveDiscountPercent,
  getDiscountedPrice,
  formatDiscountEndDate,
} from '../utils/format';

export default function ProductPage() {
  const { slug } = useParams();
  const addItem = useCartStore(state => state.addItem);
  const cartItems = useCartStore(state => state.items);

  const [product, setProduct] = useState(null);
  const [photos, setPhotos] = useState([]);
  const [variants, setVariants] = useState([]);
  const [materialNames, setMaterialNames] = useState([]);

  const [loading, setLoading] = useState(true);
  const [activePhoto, setActivePhoto] = useState(0);
  const [brokenUrls, setBrokenUrls] = useState(() => new Set());
  const [selectedColor, setSelectedColor] = useState(null);
  const [selectedSize, setSelectedSize] = useState(null);
  const [added, setAdded] = useState(false);

  const markUrlBroken = (url) => {
    if (!url) return;
    setBrokenUrls(prev => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  useEffect(() => {
    let cancelled = false;

    async function loadProduct() {
      setLoading(true);
      try {
        // 1. Load active product with brand, category, and materials
        const { data: groupData, error: groupErr } = await supabase
          .from('products')
          .select('id, name, slug, description, category_id, brand_id, gender, is_active, created_at, care_instructions, discount_percent, discount_ends_at, brands(name), categories(name_uk, slug), product_materials(materials(name))')
          .eq('slug', slug)
          .eq('is_active', true)
          .maybeSingle();

        if (groupErr) throw groupErr;
        if (cancelled) return;

        if (!groupData) {
          setProduct(null);
          return;
        }
        setProduct(groupData);

        const mats = (groupData.product_materials || [])
          .map(pm => pm.materials?.name)
          .filter(Boolean);
        setMaterialNames([...new Set(mats)]);

        // 2. Load photos & variants in parallel
        const [{ data: photosData }, { data: variantsData }] = await Promise.all([
          supabase
            .from('product_photos')
            .select('*')
            .eq('product_id', groupData.id)
            .order('is_main', { ascending: false })
            .order('sort_order', { ascending: true }),
          supabase
            .from('product_skus')
            .select('*, sizes(name, sort_order), colors(name, hex)')
            .eq('product_id', groupData.id),
        ]);

        if (cancelled) return;

        setPhotos(photosData || []);
        setActivePhoto(0);

        if (variantsData && variantsData.length > 0) {
          const articleIds = variantsData.map(v => v.article_id);
          const { data: pricesData } = await supabase
            .from('product_view')
            .select('article_id, price, quantity, shop_name, office_id')
            .eq('is_deleted', false)
            .in('article_id', articleIds);

          if (cancelled) return;

          const enrichedVariants = variantsData.map(v => ({
            ...v,
            color: v.colors?.name || null,
            colorHex: v.colors?.hex || null,
            size: v.sizes?.name || null,
            sizeOrder: v.sizes?.sort_order ?? 999,
            product_view: pricesData?.filter(p => p.article_id === v.article_id) || [],
          }));
          setVariants(enrichedVariants);

          const colors = [...new Set(enrichedVariants.map(v => v.color).filter(Boolean))];
          const initialColor = colors.length > 0 ? colors[0] : null;
          setSelectedColor(initialColor);

          const poolForColor = initialColor
            ? enrichedVariants.filter(v => v.color === initialColor)
            : enrichedVariants;
          const uniqueSizesForColor = [...new Set(poolForColor.map(v => v.size).filter(Boolean))];
          setSelectedSize(uniqueSizesForColor.length === 1 ? uniqueSizesForColor[0] : null);
        } else {
          setVariants([]);
          setSelectedColor(null);
          setSelectedSize(null);
        }
      } catch (err) {
        if (!cancelled) console.error('Error loading product:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    if (slug) loadProduct();
    return () => { cancelled = true; };
  }, [slug]);

  const showPreviousPhoto = () => {
    setActivePhoto(current => (current - 1 + photos.length) % photos.length);
  };

  const showNextPhoto = () => {
    setActivePhoto(current => (current + 1) % photos.length);
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 animate-pulse">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-12">
          <div className="md:col-span-5 max-w-[400px] w-full mx-auto bg-surface-muted border border-border/30 aspect-[3/4] max-h-[520px]"></div>
          <div className="md:col-span-7 space-y-5">
            <div className="h-4 bg-surface-muted w-1/3"></div>
            <div className="h-8 bg-surface-muted w-3/4"></div>
            <div className="h-8 bg-surface-muted w-1/4"></div>
            <div className="h-12 bg-surface-muted w-2/3"></div>
          </div>
        </div>
      </div>
    );
  }

  if (!product || product.is_active === false) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-20 text-center">
        <h1 className="text-3xl font-serif text-text mb-4">Товар недоступний</h1>
        <p className="text-text-light mb-6">Можливо, він був знятий з продажу або посилання застаріло.</p>
        <Link
          to="/catalog"
          className="inline-block bg-primary text-on-primary hover:bg-primary-hover px-6 py-3 text-xs font-serif uppercase tracking-widest transition-colors"
        >
          Повернутися до каталогу
        </Link>
      </div>
    );
  }

  const categoryName = getName(product.categories) || product.category || '';
  const categorySlug = product.categories?.slug || null;
  const brandName = product.brands?.name || '';

  const colorMap = new Map();
  for (const v of variants) {
    if (v.color && !colorMap.has(v.color)) {
      colorMap.set(v.color, v.colorHex);
    }
  }
  const uniqueColors = Array.from(colorMap.entries()).map(([name, hex]) => ({ name, hex }));

  const availableSizes = uniqueColors.length > 0
    ? variants.filter(v => v.color === selectedColor)
    : variants;
  const sizedVariants = availableSizes.filter(v => v.size !== null);
  const hasSizes = sizedVariants.length > 0;

  const groupedSizes = Object.values(
    sizedVariants.reduce((acc, variant) => {
      const key = variant.size;
      const views = Array.isArray(variant.product_view) ? variant.product_view : [variant.product_view];
      const qty = views.reduce((sum, view) => sum + (parseFloat(view?.quantity) || 0), 0);

      if (!acc[key]) {
        acc[key] = {
          ...variant,
          total_quantity: qty,
        };
      } else {
        acc[key].total_quantity += qty;
      }
      return acc;
    }, {})
  ).sort((a, b) => (a.sizeOrder ?? 999) - (b.sizeOrder ?? 999));

  const selectedVariants = hasSizes
    ? availableSizes.filter(v => v.size === selectedSize)
    : availableSizes;
  const selectedVariant = selectedVariants[0];

  const availabilityViews = (hasSizes && !selectedSize ? availableSizes : selectedVariants).flatMap(v =>
    (Array.isArray(v.product_view) ? v.product_view : [v.product_view]).filter(Boolean)
  );

  const totalAvailabilityQty = availabilityViews.reduce(
    (sum, view) => sum + (parseFloat(view?.quantity) || 0),
    0
  );

  // Aggregate in-stock boutiques for the selected variant (or current color)
  const inStockShops = Object.values(
    availabilityViews.reduce((acc, view) => {
      const qty = parseFloat(view?.quantity) || 0;
      if (qty <= 0 || !view?.shop_name || view.office_id === 0) return acc;
      if (!acc[view.shop_name]) {
        acc[view.shop_name] = { shop: view.shop_name, qty };
      } else {
        acc[view.shop_name].qty += qty;
      }
      return acc;
    }, {})
  );

  const selectedVariantStock = selectedVariant
    ? Math.max(
      0,
      Math.floor(
        (Array.isArray(selectedVariant.product_view) ? selectedVariant.product_view : [selectedVariant.product_view])
          .filter(Boolean)
          .reduce((sum, view) => sum + (parseFloat(view?.quantity) || 0), 0)
      )
    )
    : 0;

  const cartQtyForSelected = selectedVariant
    ? (cartItems.find(item => item.id === selectedVariant.article_id)?.quantity || 0)
    : 0;

  const canShowAvailability = !hasSizes || Boolean(selectedSize);
  const canAddToCart = Boolean(selectedVariant) && canShowAvailability && selectedVariantStock > 0;
  const reachedCartLimit = canShowAvailability && selectedVariantStock > 0 && cartQtyForSelected >= selectedVariantStock;

  const displayPrice =
    selectedVariant?.product_view?.[0]?.price ||
    availableSizes[0]?.product_view?.[0]?.price ||
    variants[0]?.product_view?.[0]?.price ||
    0;
  const activeDiscount = getActiveDiscountPercent(product);
  const finalDisplayPrice = getDiscountedPrice(displayPrice, activeDiscount);

  const handleColorSelect = (colorName) => {
    setSelectedColor(colorName);
    const nextPool = variants.filter(v => v.color === colorName);
    const nextSizes = [...new Set(nextPool.map(v => v.size).filter(Boolean))];
    setSelectedSize(nextSizes.length === 1 ? nextSizes[0] : null);
  };

  const handleAddToCart = () => {
    if (!product || !selectedVariant || !canAddToCart || reachedCartLimit) return;

    const basePrice = selectedVariant.product_view?.[0]?.price || displayPrice || 0;
    const discount = getActiveDiscountPercent(product);
    const finalPrice = getDiscountedPrice(basePrice, discount);

    addItem({
      id: selectedVariant.article_id,
      name: product.name,
      category: categoryName || null,
      price: finalPrice,
      originalPrice: discount > 0 ? basePrice : null,
      discountPercent: discount > 0 ? discount : 0,
      image: photos.length > 0 ? photos[0].url : null,
      color: selectedVariant.color,
      size: selectedVariant.size,
      slug: product.slug,
      maxStock: selectedVariantStock,
    });
    setAdded(true);
    setTimeout(() => setAdded(false), 2000);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
      <Helmet>
        <title>{product.name} — БУДУАР</title>
        <meta
          name="description"
          content={product.description || `${product.name} — купити в магазині БУДУАР у Трускавці. Доставка по Україні.`}
        />
        <meta property="og:title" content={product.name} />
        <meta property="og:description" content={product.description || ''} />
        {photos[0] && <meta property="og:image" content={photos[0].url} />}
        <meta property="og:type" content="product" />
        <script type="application/ld+json">
          {JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: product.name,
            image: photos.length > 0 ? photos.map(p => p.url) : undefined,
            description: product.description || `${product.name} — купити в магазині БУДУАР у Трускавці.`,
            brand: brandName ? { '@type': 'Brand', name: brandName } : undefined,
            offers: {
              '@type': 'Offer',
              url: typeof window !== 'undefined' ? window.location.href : '',
              priceCurrency: 'UAH',
              price: finalDisplayPrice || 0,
              availability: totalAvailabilityQty > 0
                ? 'https://schema.org/InStock'
                : 'https://schema.org/OutOfStock',
              itemCondition: 'https://schema.org/NewCondition',
            },
          }).replace(/</g, '\\u003c')}
        </script>
      </Helmet>

      {/* Хлібні крихти */}
      <nav aria-label="Навігація" className="flex items-center gap-2 text-xs text-text-light mb-5 overflow-x-auto whitespace-nowrap">
        <Link to="/" className="hover:text-primary transition-colors">Головна</Link>
        <span>/</span>
        <Link to="/catalog" className="hover:text-primary transition-colors">Каталог</Link>
        {categoryName && (
          <>
            <span>/</span>
            {categorySlug ? (
              <Link to={`/catalog?category=${categorySlug}`} className="hover:text-primary transition-colors">
                {categoryName}
              </Link>
            ) : (
              <span>{categoryName}</span>
            )}
          </>
        )}
        <span>/</span>
        <span className="text-text truncate max-w-[240px] sm:max-w-xs">{product.name}</span>
      </nav>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-10 items-start">
        {/* Ліва колонка — компактна фотогалерея (вміщується в один екран) */}
        <div className="md:col-span-5 flex flex-col-reverse lg:flex-row gap-3 items-center lg:items-start justify-center">
          {photos.length > 1 && (
            <div className="flex lg:flex-col gap-2.5 overflow-x-auto lg:overflow-y-auto lg:max-h-[500px] pb-1 lg:pb-0 shrink-0">
              {photos.map((photo, idx) => (
                <button
                  key={photo.id || idx}
                  type="button"
                  onClick={() => setActivePhoto(idx)}
                  className={`relative w-14 sm:w-16 aspect-[3/4] border overflow-hidden flex-shrink-0 bg-surface transition-all ${
                    activePhoto === idx
                      ? 'border-primary ring-1 ring-primary opacity-100'
                      : 'border-border/30 opacity-70 hover:opacity-100'
                  }`}
                >
                  {photo.url && !brokenUrls.has(photo.url) ? (
                    <img
                      src={photo.url}
                      alt={photo.alt_text || `${product.name} — фото ${idx + 1}`}
                      onError={() => markUrlBroken(photo.url)}
                      className="w-full h-full object-contain p-0.5 boudoir-photo"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-surface text-primary text-[9px] font-serif tracking-widest">
                      БУДУАР
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}

          <div className="relative w-full max-w-[390px] aspect-[3/4] max-h-[500px] border border-border/35 overflow-hidden bg-surface">
            {photos.length > 0 && photos[activePhoto]?.url && !brokenUrls.has(photos[activePhoto].url) ? (
              <img
                src={photos[activePhoto].url}
                alt={photos[activePhoto].alt_text || product.name}
                onError={() => markUrlBroken(photos[activePhoto].url)}
                className="w-full h-full object-contain p-2 transition-opacity duration-300 boudoir-photo"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center bg-surface text-primary p-6 text-center">
                <span className="font-serif text-2xl tracking-[0.25em] uppercase">БУДУАР</span>
                <span className="text-xs text-text-light mt-2 tracking-widest uppercase">Фото очікується</span>
              </div>
            )}

            {activeDiscount > 0 && (
              <span className="absolute top-3 left-3 bg-primary text-on-primary text-xs font-serif font-semibold tracking-wider px-2.5 py-1 shadow-sm">
                -{activeDiscount}%
              </span>
            )}

            {photos.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={showPreviousPhoto}
                  aria-label="Попередня фотографія"
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1.5 bg-surface/85 border border-border/40 text-text hover:bg-primary hover:text-on-primary transition-colors"
                >
                  <ChevronLeft className="h-5 w-5" strokeWidth={1.5} />
                </button>
                <button
                  type="button"
                  onClick={showNextPhoto}
                  aria-label="Наступна фотографія"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 bg-surface/85 border border-border/40 text-text hover:bg-primary hover:text-on-primary transition-colors"
                >
                  <ChevronRight className="h-5 w-5" strokeWidth={1.5} />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Права колонка — структурована інформація про товар на першому екрані */}
        <div className="md:col-span-7 flex flex-col">
          {(brandName || categoryName) && (
            <div className="flex items-center gap-2 text-xs text-text-light uppercase tracking-[0.16em] font-serif flex-wrap mb-1.5">
              {brandName && <span className="text-primary font-semibold">{brandName}</span>}
              {brandName && categoryName && <span aria-hidden="true">·</span>}
              {categoryName && <span>{categoryName}</span>}
            </div>
          )}

          <h1 className="text-2xl sm:text-3xl font-serif text-text mb-3 leading-snug">
            {product.name}
          </h1>

          {/* Ціна + статус наявності в один компактний блок */}
          <div className="flex items-baseline justify-between gap-4 flex-wrap pb-4 mb-5 border-b border-border/30">
            <div>
              <div className="flex items-baseline gap-3 flex-wrap">
                <p className="text-2xl sm:text-3xl font-serif text-primary font-semibold whitespace-nowrap">
                  {formatPrice(finalDisplayPrice)}
                </p>
                {activeDiscount > 0 && (
                  <p className="text-lg font-serif text-text-light line-through whitespace-nowrap">
                    {formatPrice(displayPrice)}
                  </p>
                )}
              </div>
              {activeDiscount > 0 && product.discount_ends_at && (
                <p className="text-xs text-text-light mt-1">
                  Акція діє до {formatDiscountEndDate(product.discount_ends_at)} включно
                </p>
              )}
            </div>

            <span
              className={`text-xs font-medium px-2.5 py-1 border ${
                totalAvailabilityQty > 0
                  ? 'text-success border-success/30 bg-success/5'
                  : 'text-danger border-danger/30 bg-danger/5'
              }`}
            >
              {totalAvailabilityQty > 0 ? 'Є в наявності' : 'Немає в наявності'}
            </span>
          </div>

          {/* Вибір кольору */}
          {uniqueColors.length > 0 && (
            <div className="mb-5">
              <div className="text-xs uppercase tracking-wider text-text-light mb-2">
                Колір: <span className="text-text font-medium normal-case tracking-normal">{selectedColor}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {uniqueColors.map(({ name, hex }) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => handleColorSelect(name)}
                    className={`inline-flex items-center gap-2 px-3.5 py-1.5 border text-sm transition-all ${
                      selectedColor === name
                        ? 'border-primary bg-primary-light/60 text-text font-medium'
                        : 'border-border/35 bg-surface text-text hover:border-primary'
                    }`}
                  >
                    {hex && (
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-border/40 shrink-0"
                        style={{ backgroundColor: hex }}
                      />
                    )}
                    {name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Вибір розміру */}
          {hasSizes && (
            <div className="mb-5">
              <div className="text-xs uppercase tracking-wider text-text-light mb-2">
                Розмір:{' '}
                <span className="text-text font-medium normal-case tracking-normal">
                  {selectedSize || 'оберіть свій розмір'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {groupedSizes.map(variant => {
                  const isOutOfStock = variant.total_quantity === 0;
                  const isSelected = selectedSize === variant.size;

                  return (
                    <button
                      key={variant.size}
                      type="button"
                      onClick={() => setSelectedSize(variant.size)}
                      className={`min-w-[44px] px-3.5 py-1.5 border text-sm transition-all ${
                        isSelected
                          ? 'border-primary bg-primary text-on-primary font-medium'
                          : isOutOfStock
                            ? 'border-border/20 bg-surface-muted text-text-light line-through opacity-55'
                            : 'border-border/40 bg-surface text-text hover:border-primary'
                      }`}
                    >
                      {variant.size}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Кнопка покупки — одразу під вибором розміру (на першому екрані) */}
          <div className="mb-6 max-w-md">
            <button
              type="button"
              disabled={!canAddToCart || reachedCartLimit}
              onClick={handleAddToCart}
              className={`w-full py-3.5 px-6 text-xs sm:text-sm font-serif tracking-widest uppercase transition-colors flex items-center justify-center gap-2 ${
                !canAddToCart || reachedCartLimit
                  ? 'bg-surface-muted text-text-light border border-border/30 cursor-not-allowed'
                  : added
                    ? 'bg-success text-on-primary'
                    : 'bg-primary text-on-primary hover:bg-primary-hover shadow-sm'
              }`}
            >
              {hasSizes && !selectedSize ? (
                'Оберіть розмір'
              ) : selectedVariantStock <= 0 ? (
                'Немає в наявності'
              ) : reachedCartLimit ? (
                `У кошику максимум (${selectedVariantStock} шт.)`
              ) : added ? (
                <>
                  <Check className="w-4 h-4" />
                  Додано в кошик
                </>
              ) : (
                'Додати в кошик'
              )}
            </button>
            {reachedCartLimit && (
              <div className="mt-2.5 text-center sm:text-left">
                <Link
                  to="/cart"
                  className="text-xs font-serif uppercase tracking-widest text-primary hover:underline underline-offset-4 focus-visible:outline-primary"
                >
                  Перейти до кошика →
                </Link>
              </div>
            )}
          </div>

          {/* Лаконічні деталі товару без перевантаження сторінки */}
          <div className="pt-4 border-t border-border/30 space-y-4 text-sm max-w-xl">
            {materialNames.length > 0 && (
              <div className="flex gap-2">
                <span className="text-text-light shrink-0">Склад:</span>
                <span className="text-text font-medium">{materialNames.join(', ')}</span>
              </div>
            )}

            {canShowAvailability && inStockShops.length > 0 && (
              <div>
                <div className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-text-light mb-1.5">
                  <MapPin className="w-3.5 h-3.5 text-primary" />
                  <span>Наявність у бутиках Трускавця:</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {inStockShops.map(loc => (
                    <span
                      key={loc.shop}
                      className="text-xs px-2.5 py-1 bg-surface border border-border/35 text-text"
                    >
                      {loc.shop}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {product.description && (
              <div>
                <h2 className="font-serif text-base font-semibold text-text mb-1">Опис</h2>
                <p className="text-text-light leading-relaxed whitespace-pre-line">
                  {product.description}
                </p>
              </div>
            )}

            {product.care_instructions && (
              <div>
                <h2 className="font-serif text-base font-semibold text-text mb-1">Догляд</h2>
                <p className="text-text-light leading-relaxed whitespace-pre-line">
                  {product.care_instructions}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
