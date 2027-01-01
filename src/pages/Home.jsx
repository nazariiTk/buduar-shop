import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, Award, Truck } from 'lucide-react';
import ProductCard from '../components/ProductCard';
import BoudoirOrnament from '../components/BoudoirOrnament';
import HomePromoStrip from '../components/HomePromoStrip';
import { Helmet } from 'react-helmet-async';
import { supabase } from '../lib/supabase';
import { getCategoryDescendantIds, HOME_FILTER_TABS } from '../utils/categoryTree';

const TRUST_ITEMS = [
  {
    key: 'boutiques',
    icon: MapPin,
    title: 'Мережа бутиків у Трускавці',
    description: 'Примірка та підбір у наших магазинах',
    to: '/contacts',
  },
  {
    key: 'brands',
    icon: Award,
    title: 'Оригінальні європейські бренди',
    description: 'Перевірена якість матеріалів і крою',
    to: '/catalog',
  },
  {
    key: 'delivery',
    icon: Truck,
    title: 'Доставка Новою Поштою по Україні',
    description: 'Швидке відправлення та зручна оплата',
    to: '/catalog',
  },
];

export default function Home() {
  const [products, setProducts] = useState([]);
  const [previousProducts, setPreviousProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTabKey, setActiveTabKey] = useState('all');
  const categoriesCacheRef = useRef(null);

  useEffect(() => {
    let active = true;

    async function loadPopular() {
      setLoading(true);
      const activeTab = HOME_FILTER_TABS.find(tab => tab.key === activeTabKey) || HOME_FILTER_TABS[0];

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

      if (activeTab.slugs) {
        if (!categoriesCacheRef.current) {
          const { data: allCats, error: catsError } = await supabase
            .from('categories')
            .select('id, parent_id, slug');
          if (catsError) {
            console.error('Error loading categories:', catsError);
            if (active) {
              setProducts([]);
              setPreviousProducts([]);
              setLoading(false);
            }
            return;
          }
          categoriesCacheRef.current = allCats || [];
        }

        const catIds = getCategoryDescendantIds(categoriesCacheRef.current, activeTab.slugs);
        if (!catIds || catIds.length === 0) {
          if (active) {
            setProducts([]);
            setPreviousProducts([]);
            setLoading(false);
          }
          return;
        }
        query = query.in('category_id', catIds);
      }

      const { data, error } = await query.limit(8);
      if (error) {
        console.error('Error loading popular products:', error);
        if (active) {
          setProducts([]);
          setPreviousProducts([]);
          setLoading(false);
        }
        return;
      }

      let fetchedProducts = data || [];

      if (fetchedProducts.length > 0) {
        const articleIds = fetchedProducts
          .map(p => {
            const mainSku = p.product_skus?.find(s => s.is_main) || p.product_skus?.[0];
            return mainSku?.article_id;
          })
          .filter(Boolean);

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
            main_photo_url: mainPhoto,
          };
        });
      }

      if (active) {
        setProducts(fetchedProducts);
        setPreviousProducts(fetchedProducts);
        setLoading(false);
      }
    }

    loadPopular();
    return () => { active = false; };
  }, [activeTabKey]);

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

      {/* Compact Hero Section */}
      <section className="py-4 md:py-6 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
        <div className="bg-surface border border-border/40 relative overflow-hidden px-5 py-6 md:py-8 lg:py-10 flex flex-col items-center text-center">
          <BoudoirOrnament variant="corner" className="w-10 h-10 md:w-14 md:h-14 text-border/70 absolute top-3 left-3 md:top-4 md:left-4 pointer-events-none" />
          <BoudoirOrnament variant="corner" className="w-10 h-10 md:w-14 md:h-14 text-border/70 absolute top-3 right-3 md:top-4 md:right-4 -scale-x-100 pointer-events-none" />
          <BoudoirOrnament variant="corner" className="w-10 h-10 md:w-14 md:h-14 text-border/70 absolute bottom-3 left-3 md:bottom-4 md:left-4 -scale-y-100 pointer-events-none" />
          <BoudoirOrnament variant="corner" className="w-10 h-10 md:w-14 md:h-14 text-border/70 absolute bottom-3 right-3 md:bottom-4 md:right-4 -scale-x-100 -scale-y-100 pointer-events-none" />

          <div className="max-w-3xl mx-auto border border-border/35 rounded-t-full px-6 sm:px-12 pt-7 sm:pt-9 pb-7 bg-background/70">
            <img
              src="/brand/logo-full.png"
              alt="БУДУАР"
              className="w-44 sm:w-52 md:w-56 h-auto mx-auto mb-2 select-none"
            />
            <p className="text-xs sm:text-sm uppercase tracking-[0.35em] text-text-light mb-3 font-serif">
              м. Трускавець
            </p>
            <BoudoirOrnament variant="divider" className="w-36 mx-auto mb-4 text-border" />

            <h1 className="text-2xl sm:text-3xl md:text-4xl font-serif text-text mb-6 leading-tight">
              Розкішна білизна, що підкреслить{' '}
              <span className="italic font-normal text-primary">вашу винятковість!</span>
            </h1>
            <Link
              to="/catalog"
              className="inline-block bg-primary text-on-primary hover:bg-primary-hover border border-border/40 px-8 py-3 text-sm font-serif uppercase tracking-widest transition-all duration-500 focus-visible:outline-primary"
            >
              Переглянути колекцію
            </Link>
          </div>
        </div>
      </section>

      {/* Editorial Promo / Collection Strip */}
      <HomePromoStrip />

      {/* Featured Products */}
      <section className="py-10 md:py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-8">
            <img
              src="/brand/crown.png"
              alt=""
              aria-hidden="true"
              className="h-7 w-auto mx-auto mb-3 opacity-90 select-none"
            />
            <h2 className="text-3xl md:text-4xl font-serif text-text">Популярні моделі</h2>
            <BoudoirOrnament variant="divider" className="w-36 mx-auto mt-3 text-border" />
          </div>

          <div className={`flex justify-start sm:justify-center gap-3 mb-8 overflow-x-auto pb-2 scrollbar-hide ${loading ? 'pointer-events-none' : ''}`}>
            {HOME_FILTER_TABS.map(tab => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTabKey(tab.key)}
                className={`px-5 py-2.5 border text-sm font-serif tracking-wider uppercase transition-all duration-300 whitespace-nowrap focus-visible:outline-primary ${
                  activeTabKey === tab.key
                    ? 'bg-primary border-primary text-on-primary shadow-sm'
                    : 'bg-surface border-border/40 text-text hover:border-primary'
                }`}
              >
                {tab.name}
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
          ) : !loading && products.length === 0 ? (
            <div className="bg-surface border border-border/40 p-10 text-center max-w-2xl mx-auto">
              <BoudoirOrnament variant="divider" className="w-24 mx-auto mb-4 text-border" />
              <p className="font-serif text-xl text-text mb-2">
                У цій категорії скоро з’являться нові моделі
              </p>
              <p className="text-sm text-text-light mb-6">
                Перегляньте інші розділи або увесь актуальний каталог «Будуар».
              </p>
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveTabKey('all')}
                  className="bg-primary text-on-primary hover:bg-primary-hover border border-border/40 px-6 py-2.5 text-xs font-serif uppercase tracking-widest transition-colors focus-visible:outline-primary"
                >
                  Показати всі
                </button>
                <Link
                  to="/catalog"
                  className="border border-border/60 bg-background text-text px-6 py-2.5 text-xs font-serif uppercase tracking-widest hover:border-primary transition-colors focus-visible:outline-primary"
                >
                  До каталогу
                </Link>
              </div>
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

          <div className="text-center mt-10">
            <Link
              to="/catalog"
              className="inline-block border border-border/60 bg-surface text-text px-8 py-3.5 text-sm font-serif tracking-widest uppercase hover:bg-primary hover:border-primary hover:text-on-primary transition-all duration-300 focus-visible:outline-primary"
            >
              Переглянути всі
            </Link>
          </div>
        </div>
      </section>

      {/* Boutique Trust Strip */}
      <section className="px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto pb-12 md:pb-16">
        <div className="bg-surface-muted/60 border border-border/35 grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-border/30">
          {TRUST_ITEMS.map(item => {
            const Icon = item.icon;
            return (
              <Link
                key={item.key}
                to={item.to}
                className="group p-6 flex items-center gap-4 hover:bg-surface/70 transition-colors duration-300 focus-visible:outline-primary"
              >
                <div className="w-10 h-10 shrink-0 rounded-full bg-surface border border-border/40 flex items-center justify-center text-primary">
                  <Icon className="w-5 h-5" />
                </div>
                <div>
                  <p className="font-serif text-base text-text group-hover:text-primary transition-colors">
                    {item.title}
                  </p>
                  <p className="text-xs text-text-light mt-0.5">{item.description}</p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
