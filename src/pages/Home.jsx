import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import ProductCard from '../components/ProductCard';
import BoudoirOrnament from '../components/BoudoirOrnament';
import { Helmet } from 'react-helmet-async';
import { supabase } from '../lib/supabase';

export default function Home() {
  const [products, setProducts] = useState([]);
  const [previousProducts, setPreviousProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeCategory, setActiveCategory] = useState(null);

  async function fetchPopular(categorySlug) {
    let query = supabase
      .from('products')
      .select(`
        id, name, slug, category_id, brand_id, gender, is_active, created_at, discount_percent, discount_ends_at,
        product_photos(url, is_main), 
        product_skus(article_id, is_main),
        categories(slug),
        brands(name, name_cyrillic)
      `)
      .eq('is_active', true)
      .order('created_at', { ascending: false });

    if (categorySlug) {
      const { data: allCats } = await supabase.from('categories').select('id, parent_id, slug');
      const rootCat = allCats?.find(c => c.slug === categorySlug);
      if (rootCat) {
        const children = allCats.filter(c => c.parent_id === rootCat.id);
        const grandchildren = allCats.filter(c => children.some(ch => ch.id === c.parent_id));
        const catIds = [
          rootCat.id,
          ...children.map(c => c.id),
          ...grandchildren.map(c => c.id),
        ];
        query = query.in('category_id', catIds);
      } else {
        return [];
      }
    }

    const { data, error } = await query.limit(8);
    if (error) {
      console.error('Error loading popular products:', error);
      return [];
    }
    let fetchedProducts = data || [];

    // 3. Збагачуємо даними цін
    if (fetchedProducts.length > 0) {
      const articleIds = fetchedProducts.map(p => {
        const mainSku = p.product_skus?.find(s => s.is_main) || p.product_skus?.[0];
        return mainSku?.article_id;
      }).filter(Boolean);
      
      let priceMap = {};

      if (articleIds.length > 0) {
        const { data: priceData } = await supabase
          .from('product_view')
          .select('article_id, price')
          .eq('is_deleted', false)
          .in('article_id', articleIds);
          
        if (priceData) {
          priceMap = priceData.reduce((acc, curr) => {
            if (!acc[curr.article_id] || acc[curr.article_id] > curr.price) {
              acc[curr.article_id] = curr.price;
            }
            return acc;
          }, {});
        }
      }

      fetchedProducts = fetchedProducts.map(p => {
        const mainSku = p.product_skus?.find(s => s.is_main) || p.product_skus?.[0];
        const mainArticleId = mainSku?.article_id;
        const mainPhoto = p.product_photos?.find(photo => photo.is_main)?.url || p.product_photos?.[0]?.url || null;

        return {
          ...p,
          price: priceMap[mainArticleId] || 0,
          main_photo_url: mainPhoto
        };
      });
    }

    return fetchedProducts;
  }

  useEffect(() => {
    let active = true;
    async function run() {
      setLoading(true);
      const data = await fetchPopular(activeCategory);
      if (active) {
        setProducts(data);
        setPreviousProducts(data);
        setLoading(false);
      }
    }
    run();
    return () => { active = false; };
  }, [activeCategory]);

  const categories = [
    { name: 'Всі', slug: null },
    { name: 'Білизна', slug: 'lingerie' },
    { name: 'Піжами', slug: 'sleepwear' },
    { name: 'Купальники', slug: 'swimwear' },
  ];

  return (
    <div>
      <Helmet>
        <title>БУДУАР — Бутик розкішної білизни</title>
        <meta name="description" content="Магазин ексклюзивної білизни, піжам та купальників БУДУАР у Трускавці. Широкий асортимент та доставка по Україні." />
        <meta property="og:title" content="БУДУАР — Бутик розкішної білизни" />
        <meta property="og:description" content="Магазин ексклюзивної білизни, піжам та купальників БУДУАР у Трускавці. Широкий асортимент та доставка по Україні." />
        <meta property="og:type" content="website" />
        <script type="application/ld+json">
          {JSON.stringify({
            "@context": "https://schema.org",
            "@type": "WebSite",
            "name": "БУДУАР",
            "url": typeof window !== 'undefined' ? window.location.origin : '',
            "potentialAction": {
              "@type": "SearchAction",
              "target": {
                "@type": "EntryPoint",
                "urlTemplate": `${typeof window !== 'undefined' ? window.location.origin : ''}/catalog?search={search_term_string}`
              },
              "query-input": "required name=search_term_string"
            }
          }).replace(/</g, '\\u003c')}
        </script>
        <script type="application/ld+json">
          {JSON.stringify({
            "@context": "https://schema.org",
            "@type": "Organization",
            "name": "БУДУАР",
            "url": typeof window !== 'undefined' ? window.location.origin : '',
            "logo": `${typeof window !== 'undefined' ? window.location.origin : ''}/brand/logo-full.png`,
            "description": "Розкішна білизна, що підкреслить вашу винятковість! Бутик білизни у Трускавці.",
            "address": {
              "@type": "PostalAddress",
              "addressLocality": "Трускавець",
              "addressCountry": "UA"
            }
          }).replace(/</g, '\\u003c')}
        </script>
      </Helmet>
      {/* Hero Section */}
      <section className="py-6 md:py-8 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
        <div className="bg-surface border border-border/40 relative overflow-hidden px-5 py-10 md:py-14 lg:py-16 flex flex-col items-center text-center">
          <BoudoirOrnament variant="corner" className="w-12 h-12 md:w-16 md:h-16 text-border/70 absolute top-3 left-3 md:top-4 md:left-4 pointer-events-none" />
          <BoudoirOrnament variant="corner" className="w-12 h-12 md:w-16 md:h-16 text-border/70 absolute top-3 right-3 md:top-4 md:right-4 -scale-x-100 pointer-events-none" />
          <BoudoirOrnament variant="corner" className="w-12 h-12 md:w-16 md:h-16 text-border/70 absolute bottom-3 left-3 md:bottom-4 md:left-4 -scale-y-100 pointer-events-none" />
          <BoudoirOrnament variant="corner" className="w-12 h-12 md:w-16 md:h-16 text-border/70 absolute bottom-3 right-3 md:bottom-4 md:right-4 -scale-x-100 -scale-y-100 pointer-events-none" />

          <div className="max-w-3xl mx-auto border border-border/35 rounded-t-full px-6 sm:px-14 pt-10 sm:pt-12 pb-10 bg-background/70">
            <img
              src="/brand/logo-full.png"
              alt="БУДУАР"
              className="w-52 sm:w-64 md:w-72 h-auto mx-auto mb-3 select-none"
            />
            <p className="text-xs sm:text-sm uppercase tracking-[0.35em] text-text-light mb-4 font-serif">
              м. Трускавець
            </p>
            <BoudoirOrnament variant="divider" className="w-40 mx-auto mb-5 text-border" />

            <h1 className="text-3xl sm:text-4xl md:text-5xl font-serif text-text mb-4 leading-tight">
              Розкішна білизна, що підкреслить{' '}
              <span className="italic font-normal text-primary">вашу винятковість!</span>
            </h1>
            <p className="text-base sm:text-lg text-text-light max-w-xl mx-auto mb-8 leading-relaxed">
              Колекція вишуканої білизни, домашнього одягу, піжам та купальників із мережі бутиків «Будуар».
            </p>
            <Link
              to="/catalog"
              className="inline-block bg-primary text-on-primary hover:bg-primary-hover border border-border/40 px-9 py-4 text-sm font-serif uppercase tracking-widest transition-all duration-500"
            >
              Переглянути колекцію
            </Link>
          </div>
        </div>
      </section>

      {/* Featured Products */}
      <section className="py-16 md:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-10">
            <img
              src="/brand/crown.png"
              alt=""
              aria-hidden="true"
              className="h-7 w-auto mx-auto mb-3 opacity-90 select-none"
            />
            <h2 className="text-3xl md:text-4xl font-serif text-text">Популярні моделі</h2>
            <BoudoirOrnament variant="divider" className="w-36 mx-auto mt-3 text-border" />
          </div>

          <div className={`flex justify-center gap-3 mb-10 overflow-x-auto pb-2 scrollbar-hide ${loading ? 'pointer-events-none' : ''}`}>
            {categories.map(cat => (
              <button
                key={cat.name}
                onClick={() => setActiveCategory(cat.slug)}
                className={`px-6 py-2.5 border text-sm font-serif tracking-wider uppercase transition-all duration-300 whitespace-nowrap ${
                  activeCategory === cat.slug
                    ? 'bg-primary border-primary text-on-primary shadow-sm'
                    : 'bg-surface border-border/40 text-text hover:border-primary'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>

          {loading && previousProducts.length === 0 ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-6">
              {[...Array(8)].map((_, i) => (
                <div key={i} className="animate-pulse">
                  <div className="aspect-[3/4] bg-surface-muted border border-border/20 mb-3"></div>
                  <div className="h-4 bg-surface-muted border border-border/20 w-3/4 mb-2"></div>
                  <div className="h-4 bg-surface-muted border border-border/20 w-1/2"></div>
                </div>
              ))}
            </div>
          ) : (
            <div className={`grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-6 transition-opacity duration-300 ${
              loading ? 'opacity-50 pointer-events-none' : 'opacity-100'
            }`}>
              {(loading ? previousProducts : products).map(product => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          )}

          <div className="text-center mt-12">
            <Link
              to="/catalog"
              className="inline-block border border-border/60 bg-surface text-text px-8 py-3.5 text-sm font-serif tracking-widest uppercase hover:bg-primary hover:border-primary hover:text-on-primary transition-all duration-300"
            >
              Переглянути всі
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
