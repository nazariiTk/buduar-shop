import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { Loader2, Check, Search, X } from 'lucide-react';
import { uploadProductImage, buildSafeImagePath, ALLOWED_IMAGE_ACCEPT } from '../../services/storage.service';
import useAiMetricsStore from '../../store/useAiMetricsStore';
import { getName, formatPrice } from '../../utils/format';

export default function AdminProducts() {
  const [articles, setArticles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [totalCount, setTotalCount] = useState(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [inStockOnly, setInStockOnly] = useState(true);
  const [fetchError, setFetchError] = useState('');

  const [selectedIds, setSelectedIds] = useState(new Set());

  // Parsing Queue State
  const [parsingQueue, setParsingQueue] = useState([]);
  const [isParsing, setIsParsing] = useState(false);
  const [currentParsed, setCurrentParsed] = useState(null);

  // Categories for grouped select
  const [categories, setCategories] = useState([]);
  const [groupedCategories, setGroupedCategories] = useState([]);

  // Dictionaries
  const [brands, setBrands] = useState([]);
  const [colors, setColors] = useState([]);
  const [sizes, setSizes] = useState([]);
  const [materials, setMaterials] = useState([]);

  const reloadDicts = async () => {
    const [b, c, s, m] = await Promise.all([
      supabase.from('brands').select('*').order('name'),
      supabase.from('colors').select('*').order('name'),
      supabase.from('sizes').select('*').order('sort_order'),
      supabase.from('materials').select('*').order('sort_order'),
    ]);
    setBrands(b.data || []);
    setColors(c.data || []);
    setSizes(s.data || []);
    setMaterials(m.data || []);
  };

  useEffect(() => {
    async function loadCategories() {
      const { data } = await supabase.from('categories').select('*').order('sort_order');
      if (data) {
        setCategories(data);
        const parents = data.filter(c => !c.parent_id);
        const grouped = parents.map(p => ({
          ...p,
          children: data.filter(c => c.parent_id === p.id)
        }));
        setGroupedCategories(grouped);
      }
    }
    loadCategories();
  }, []);

  const checkExistingGroup = async (baseCode) => {
    if (!baseCode) return null;
    const { data } = await supabase.from('products').select('id, name').eq('base_article_code', baseCode).limit(1).maybeSingle();
    return data || null;
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 500);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const isProcessingRef = useRef(false);
  const fetchSeqRef = useRef(0);

  const fetchArticles = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setFetchError('');
    try {
      // Fetch unlinked articles using RPC
      const trimmedSearch = debouncedQuery.trim();
      const filters = {
        p_search: trimmedSearch,
        p_in_stock: inStockOnly
      };
      const [{ data, error }, { data: count, error: countError }] = await Promise.all([
        supabase.rpc('get_unlinked_articles', {
          p_limit: 50,
          p_offset: page * 50,
          ...filters
        }),
        supabase.rpc('get_unlinked_articles_count', filters)
      ]);

      if (seq !== fetchSeqRef.current) return;
      if (error) throw error;

      const formatted = (data || []).map(row => ({
        id: row.code,
        code: row.code,
        text_name: row.text_name,
        barcode: row.articles?.[0]?.barcode || null,
        price: row.articles?.[0]?.price ?? null,
        first_article_id: row.articles?.[0]?.article_id ?? null,
        total_quantity: row.total_quantity,
        articles: row.articles || [],
        locations: (row.articles || []).map(a => ({ shop: a.shop_name, qty: a.quantity }))
      }));

      setArticles(formatted);
      setSelectedIds(new Set());
      if (countError) {
        console.warn('Could not load total unlinked product count:', countError);
        setTotalCount(page * 50 + formatted.length + (formatted.length === 50 ? 1 : 0));
      } else {
        setTotalCount(Number(count) || 0);
      }
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      console.error('Error fetching articles:', err);
      setFetchError(err.message || 'Не вдалося завантажити товари');
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [page, debouncedQuery, inStockOnly]);

  const toggleSelect = (id) => {
    const newSet = new Set(selectedIds);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setSelectedIds(newSet);
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === articles.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(articles.map(a => a.id)));
    }
  };

  // Start parsing selected
  const handleParseSelected = () => {
    const toParse = articles.filter(a => selectedIds.has(a.id));
    setParsingQueue(toParse);
    setSelectedIds(new Set());
  };

  const handleParseSingle = (article) => {
    setParsingQueue([article]);
  };

  const handleManualSingle = async (article) => {
    setIsParsing(true);
    try {
      const baseCode = article.code; // Use article.code directly
      
      const { data: allArticles, error: fetchErr } = await supabase
        .from('product_view')
        .select('*')
        .eq('is_deleted', false)
        .eq('code', baseCode);

      if (fetchErr) throw fetchErr;

      const articleIds = allArticles?.map(a => a.article_id) || [];
      if (articleIds.length === 0) {
        alert('Артикули для цього коду не знайдені.');
        return;
      }

      const { data: linkedSkus, error: linkedError } = await supabase
        .from('product_skus')
        .select('article_id')
        .in('article_id', articleIds);

      if (linkedError) throw linkedError;

      const linkedSet = new Set(linkedSkus?.map(s => s.article_id) || []);
      const uniqueVariantsMap = new Map();
      (allArticles || []).forEach(a => {
        if (!linkedSet.has(a.article_id) && !uniqueVariantsMap.has(a.article_id)) {
          uniqueVariantsMap.set(a.article_id, a);
        }
      });
      const uniqueVariants = Array.from(uniqueVariantsMap.values());

      if (uniqueVariants.length === 0) {
        alert('Всі варіанти для цього коду вже додані до товарів!');
        setArticles(prev => prev.filter(a => a.id !== article.id));
        return;
      }
      
      const existingGroup = await checkExistingGroup(baseCode);

      setCurrentParsed({
        article,
        parsed: {
          brand: null,
          product_type: '',
          base_name: article.text_name,
          category_slug: null,
          confidence: null,
          description: '',
          keywords: '',
          base_article_code: baseCode,
          variants: []
        },
        isManual: true,
        autoGroup: existingGroup,
        uniqueVariants
      });
    } catch (err) {
      console.error('Manual open error:', err);
      alert('Помилка завантаження варіантів: ' + (err.message || 'Невідома помилка'));
    } finally {
      setIsParsing(false);
    }
  };

  const processQueue = useCallback(async () => {
    setIsParsing(true);
    const article = parsingQueue[0];
    try {
      // Отримуємо всі варіанти цього коду
      const { data: allArticles, error: fetchErr } = await supabase
        .from('product_view')
        .select('*')
        .eq('is_deleted', false)
        .eq('code', article.code);
        
      if (fetchErr) throw fetchErr;

      // Отримуємо вже прив'язані артикули, щоб виключити їх
      const articleIds = allArticles?.map(a => a.article_id) || [];
      if (articleIds.length === 0) {
        alert('Артикули для цього коду не знайдені.');
        setParsingQueue(prev => prev.slice(1));
        setIsParsing(false);
        return;
      }
      const { data: linkedSkus, error: linkedError } = await supabase
        .from('product_skus')
        .select('article_id')
        .in('article_id', articleIds);

      if (linkedError) throw linkedError;
        
      const linkedSet = new Set(linkedSkus?.map(s => s.article_id) || []);

      const uniqueVariantsMap = new Map();
      (allArticles || []).forEach(a => {
        if (!linkedSet.has(a.article_id) && !uniqueVariantsMap.has(a.article_id)) {
          uniqueVariantsMap.set(a.article_id, a);
        }
      });
      const uniqueVariants = Array.from(uniqueVariantsMap.values());
      
      if (uniqueVariants.length === 0) {
        alert('Всі варіанти для цього коду вже додані до товарів!');
        setArticles(prev => prev.filter(a => a.id !== article.id));
        setParsingQueue(prev => prev.slice(1));
        setIsParsing(false);
        return;
      }
      
      const variantsText = uniqueVariants.map(v => `- id: ${v.article_id}, назва: ${v.text_name}`).join('\n');
      const availableBrands = brands
        .map(b => (b.name_cyrillic ? `${b.name} (${b.name_cyrillic})` : b.name))
        .join(', ');
      const availableColors = colors.map(c => c.name).join(', ');
      const availableSizes = sizes.map(s => s.name).join(', ');

      const promptText = `Розбери картку товару магазину білизни та одягу «Будуар».
Код товару: ${article.code}

У нас є такі унікальні артикули (варіанти) для цього коду:
${variantsText}

Доступні бренди в базі: ${availableBrands}
Доступні кольори в базі: ${availableColors}
Доступні розміри в базі: ${availableSizes}

Зістав бренд, а також кожен варіант ТІЛЬКИ з доступними брендами, кольорами та розмірами з наданих списків. Якщо точного збігу немає, поверни null.

Правила для поля "base_name" (назви картки товару):
1. Звичайний літературний регістр українською мовою — ЖОДНОГО CAPS LOCK.
2. КАТЕГОРИЧНО ЗАБОРОНЕНО додавати код/артикул моделі (напр. ET1000, EB1002, 503, L1705) у "base_name", "description" або "keywords" — покупець не повинен бачити виробничий артикул!
3. НЕ дублюй назву бренду в "base_name" (на сайті бренд виводиться окремим рядком над назвою).
4. НЕ додавай у "base_name" колір або розмір.
5. Формула: "[Для кого + Тип виробу / ключова особливість крою українською]".
   Приклади правильних "base_name":
   - "Чоловіча футболка з круглим вирізом"
   - "Чоловічі труси-боксери"
   - "Жіночі бавовняні трусики-сліпи"
   - "Жіночий купальник"

Згенеруй також привабливий SEO-опис товару на 2-3 речення (БЕЗ артикула/коду моделі), використовуючи розпізнані характеристики (бренд, тип, матеріали), а в "keywords" додай українські синоніми та назву бренду як латиницею, так і кирилицею (без артикула).

Поверни ТІЛЬКИ JSON без жодного тексту навколо:
{
  "brand_name": "оригінальна назва бренду зі списку доступних брендів або null",
  "product_type": "тип товару українською (піжама/бюстгальтер/труси/купальник/халат/майка/блуза/боді/комплект/шорти/футболка/іграшка тощо)",
  "base_name": "охайна назва картки товару за формулою вище",
  "description": "текст SEO-опису",
  "category_slug": "обери одне: bras/panties/sets/bodysuits/pajamas/robes/nightgowns/swimsuits/bikinis/swim-tunics/towels/hats/sunglasses/flip-flops/suitcases/bags/kids-lingerie/kids-pajamas/kids-swimwear/toys",
  "keywords": "українські ключові слова через кому (синоніми, матеріал, призначення, стать)",
  "gender": "women/men/kids/unisex — визначити з контексту",
  "materials": ["Бавовна", "Еластан"],
  "variants": [
    { "article_id": 123, "color_ua": "обраний колір або null", "size": "обраний розмір або null" }
  ],
  "confidence": 0.95
}`;

      const { data, error, response: supResponse } = await supabase.functions.invoke('parse-product', {
        body: { promptText }
      });

      if (error) {
        let details = '';
        if (error.context instanceof Response) {
          try {
            const body = await error.context.clone().json();
            const providerMessage = body?.error?.message || body?.error;
            if (providerMessage) details = `: ${providerMessage}`;
          } catch {
            // Keep the SDK error when the function response is not JSON.
          }
        }
        throw new Error((error.message || 'Помилка при виконанні серверної функції parse-product') + details);
      }

      if (data?.error) {
        throw new Error(data.error.error?.message || data.error || 'Помилка API');
      }

      const updateAiMetrics = useAiMetricsStore.getState().updateMetrics;
      if (supResponse?.headers) {
        updateAiMetrics({
          requestsLimit: supResponse.headers.get('x-ratelimit-limit-requests'),
          requestsRemaining: supResponse.headers.get('x-ratelimit-remaining-requests'),
          requestsReset: supResponse.headers.get('x-ratelimit-reset-requests'),
          tokensLimit: supResponse.headers.get('x-ratelimit-limit-tokens'),
          tokensRemaining: supResponse.headers.get('x-ratelimit-remaining-tokens'),
          tokensReset: supResponse.headers.get('x-ratelimit-reset-tokens'),
        });
      }

      if (!data.choices || data.choices.length === 0) {
        throw new Error('Неочікувана відповідь від API: ' + JSON.stringify(data));
      }

      const text = data.choices[0].message.content;
      const clean = text.replace(/```json|```/g, '').trim();
      const parsedData = JSON.parse(clean);

      // Знайти бренд по оригінальній або кириличній назві (без автостворення)
      if (parsedData.brand_name) {
        const rawBrand = parsedData.brand_name.trim().toLowerCase();
        const found = brands.find(b => {
          if (b.name?.trim().toLowerCase() === rawBrand) return true;
          if (!b.name_cyrillic) return false;
          return b.name_cyrillic
            .split(',')
            .some(alias => alias.trim().toLowerCase() === rawBrand);
        });
        if (found) parsedData.brand_id = found.id;
      }

      // Знайти матеріали
      if (parsedData.materials) {
        parsedData.material_ids = parsedData.materials
          .map(name => materials.find(m => m.name.toLowerCase() === name.toLowerCase())?.id)
          .filter(Boolean);
      }

      const baseCode = article.code; // Use article.code directly
      parsedData.base_article_code = baseCode;

      const existingGroup = await checkExistingGroup(baseCode);

      setCurrentParsed({ article, parsed: parsedData, autoGroup: existingGroup, uniqueVariants });
    } catch (err) {
      console.error('Parsing error:', err);
      alert('Помилка парсингу для артикула: ' + article.code + '. ' + err.message);
      // Stop the queue on error (especially for 429 Rate Limit)
      setParsingQueue([]);
    } finally {
      setIsParsing(false);
    }
  }, [parsingQueue, colors, sizes, brands, materials]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void reloadDicts();
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchArticles();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchArticles]);

  useEffect(() => {
    if (parsingQueue.length > 0 && !currentParsed && !isProcessingRef.current) {
      isProcessingRef.current = true;
      processQueue().finally(() => {
        isProcessingRef.current = false;
      });
    }
  }, [parsingQueue.length, currentParsed, processQueue]);

  const handleSaveParsed = async (saveData, saveMode, selectedProductId, selectedPhotos) => {
    const uploadedPaths = [];
    try {
      const article = currentParsed.article;
      let targetProductId = selectedProductId;
      
      let productData = null;
      
      if (saveMode === 'new') {
        const slug = generateSlug(saveData.base_name) || 'tovar';
          
        targetProductId = crypto.randomUUID(); // генеруємо ID заздалегідь для збереження фото
        
        productData = {
          name: saveData.base_name,
          slug: slug + '-' + Date.now(),
          category_id: saveData.category_id || null,
          description: saveData.description || '',
          keywords: saveData.keywords || null,
          base_article_code: saveData.base_article_code || null,
          brand_id: saveData.brand_id || null,
          gender: saveData.gender || null,
          is_active: true
        };
      } else {
        if (!targetProductId) throw new Error('Оберіть товар');
      }

      // 1. Upload photos to Storage
      let uploadedPhotos = [];
      if (selectedPhotos && selectedPhotos.length > 0) {
        const photoPromises = selectedPhotos.map(async (file, index) => {
          const path = buildSafeImagePath(targetProductId, file);
          const url = await uploadProductImage(file, path);
          uploadedPaths.push(path);
          return {
            url,
            sort_order: index,
            is_main: saveMode === 'new' && index === 0
          };
        });
        uploadedPhotos = await Promise.all(photoPromises);
      }

      // 2. Prepare variants
      let variants = [];
      const mainArticleId = article.first_article_id ?? saveData.variants?.[0]?.article_id ?? null;
      if (saveData.variants && saveData.variants.length > 0) {
        variants = saveData.variants.map((v, idx) => ({
          article_id: v.article_id,
          size_id: v.size_id || null,
          color_id: v.color_id || null,
          is_main: mainArticleId !== null ? v.article_id === mainArticleId : idx === 0,
          barcode: v.barcode || null
        }));
      } else if (mainArticleId !== null) {
        variants = [{
          article_id: mainArticleId,
          size_id: null,
          color_id: null,
          is_main: true,
          barcode: article.barcode || null
        }];
      } else {
        throw new Error('Не вдалося визначити числовий article_id для збереження товару.');
      }

      // 3. Save atomically via RPC
      const { error } = await supabase.rpc('save_parsed_product', {
        p_product_id: saveMode === 'existing' ? parseInt(targetProductId, 10) : null,
        p_product_data: productData,
        p_photos: uploadedPhotos.length > 0 ? uploadedPhotos : null,
        p_variants: variants,
        p_materials: saveData.material_ids?.length > 0 ? saveData.material_ids : null
      });

      if (error) throw error;

      // Success
      setArticles(prev => prev.filter(a => a.id !== article.id));
      setTotalCount(prev => Math.max(0, prev - 1));

      // Next in queue
      setCurrentParsed(null);
      setParsingQueue(prev => prev.slice(1));

    } catch (err) {
      if (uploadedPaths.length > 0) {
        try {
          await supabase.storage.from('products').remove(uploadedPaths);
        } catch (cleanupErr) {
          console.error('Storage rollback error:', cleanupErr);
        }
      }
      console.error('Save error:', err);
      alert('Помилка при збереженні: ' + err.message);
    }
  };

  const handleCancelParsed = () => {
    setCurrentParsed(null);
    setParsingQueue(prev => prev.slice(1));
  };

  return (
    <div className="relative">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-serif text-text">Товари — парсинг</h1>
          <p className="text-sm text-text-light mt-1">Непов'язаних артикулів: {totalCount}</p>
        </div>
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2 cursor-pointer text-sm text-text whitespace-nowrap">
            <input 
              type="checkbox" 
              checked={inStockOnly} 
              onChange={(e) => {
                setInStockOnly(e.target.checked);
                setPage(0);
              }}
              className="rounded border-border/40 text-primary focus:ring-primary accent-[var(--color-primary)]"
            />
            Тільки в наявності ({'>'} 0)
          </label>
          <button
            onClick={handleParseSelected}
            disabled={selectedIds.size === 0 || isParsing || parsingQueue.length > 0}
            className="bg-primary text-on-primary px-4 py-2 rounded text-sm font-medium disabled:opacity-50 hover:bg-primary-hover transition-colors whitespace-nowrap shadow-sm"
          >
            Розпарсити обрані ({selectedIds.size})
          </button>
        </div>
      </div>

      <div className="mb-6 relative max-w-md">
        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
          <Search className="h-5 w-5 text-text-light" />
        </div>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setPage(0);
          }}
          placeholder="Пошук за назвою, кодом або штрихкодом..."
          className="block w-full pl-10 pr-10 py-2 border border-border/40 rounded-md leading-5 bg-surface text-text placeholder:text-text-light focus:outline-none focus:border-primary sm:text-sm transition-colors"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setDebouncedQuery('');
              setPage(0);
            }}
            aria-label="Очистити пошук"
            className="absolute inset-y-0 right-0 pr-3 flex items-center text-text-light hover:text-text"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {fetchError && (
        <div className="mb-4 px-4 py-3 rounded-md bg-danger/10 border border-danger/30 text-danger text-sm">
          Помилка пошуку: {fetchError}
        </div>
      )}

      <div className="bg-surface rounded-md border border-border/30 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-muted/60 border-b border-border/30 text-text-light">
              <tr>
                <th className="px-4 py-3 w-10">
                  <input
                    type="checkbox"
                    checked={articles.length > 0 && selectedIds.size === articles.length}
                    onChange={toggleSelectAll}
                    className="rounded border-border/40 accent-[var(--color-primary)]"
                  />
                </th>
                <th className="px-4 py-3 font-medium">Код</th>
                <th className="px-4 py-3 font-medium">Назва артикулу</th>
                <th className="px-4 py-3 font-medium">Штрихкод</th>
                <th className="px-4 py-3 font-medium">Ціна</th>
                <th className="px-4 py-3 font-medium text-right">Дія</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/20 text-text">
              {loading ? (
                <tr><td colSpan="6" className="p-8 text-center text-text-light">Завантаження...</td></tr>
              ) : articles.length === 0 ? (
                <tr><td colSpan="6" className="p-8 text-center text-text-light">Немає непов'язаних артикулів</td></tr>
              ) : (
                articles.map(article => (
                  <tr key={article.id} className="hover:bg-surface-muted/30 transition-colors">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(article.id)}
                        onChange={() => toggleSelect(article.id)}
                        className="rounded border-border/40 accent-[var(--color-primary)]"
                      />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-text-light whitespace-nowrap">{article.code}</td>
                    <td className="px-4 py-3 max-w-xs md:max-w-md">
                      <div className="truncate font-medium text-text cursor-help" title={article.text_name}>
                        {article.text_name}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-text-light font-mono text-xs whitespace-nowrap">{article.barcode || '—'}</td>
                    <td className="px-4 py-3 font-medium whitespace-nowrap">{formatPrice(article.price)}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        onClick={() => handleParseSingle(article)}
                        disabled={isParsing || parsingQueue.length > 0}
                        className="text-xs border border-border/40 bg-surface px-3 py-1.5 rounded hover:bg-surface-muted disabled:opacity-50 transition-colors text-text font-medium"
                      >
                        Розпарсити
                      </button>
                      <button
                        onClick={() => handleManualSingle(article)}
                        disabled={isParsing || parsingQueue.length > 0}
                        className="text-xs border border-primary/30 bg-primary/5 text-primary px-3 py-1.5 rounded hover:bg-primary/10 disabled:opacity-50 transition-colors ml-2 font-medium"
                      >
                        Вручну
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="p-4 border-t border-border/30 flex justify-between items-center bg-surface-muted/30">
          <button
            disabled={page === 0}
            onClick={() => setPage(p => p - 1)}
            className="px-3 py-1 border border-border/40 rounded text-sm disabled:opacity-50 bg-surface text-text hover:bg-surface-muted transition-colors"
          >
            Назад
          </button>
          <span className="text-sm text-text-light">Сторінка {page + 1}</span>
          <button
            disabled={(page + 1) * 50 >= totalCount}
            onClick={() => setPage(p => p + 1)}
            className="px-3 py-1 border border-border/40 rounded text-sm disabled:opacity-50 bg-surface text-text hover:bg-surface-muted transition-colors"
          >
            Вперед
          </button>
        </div>
      </div>

      {isParsing && !currentParsed && (
        <div className="fixed inset-0 bg-overlay z-50 flex items-center justify-center p-2 sm:p-4">
          <div className="bg-surface p-6 rounded-md shadow-lg border border-border/30 flex items-center gap-3 max-h-[90dvh] overflow-y-auto">
            <Loader2 className="animate-spin text-primary h-6 w-6" />
            <span className="text-text font-medium">ШІ аналізує товар...</span>
          </div>
        </div>
      )}

      {currentParsed && (
        <ParsingModal
          data={currentParsed}
          groupedCategories={groupedCategories}
          categories={categories}
          brands={brands}
          colors={colors}
          sizes={sizes}
          materials={materials}
          onSave={handleSaveParsed}
          onCancel={handleCancelParsed}
          reloadDicts={reloadDicts}
        />
      )}
    </div>
  );
}

function ParsingModal({ data, groupedCategories, categories, brands, colors, sizes, materials, onSave, onCancel, reloadDicts }) {
  const isManual = data.isManual || false;

  // Try to find the category ID if AI returned a slug
  const matchedCat = categories.find(c => c.slug === data.parsed.category_slug);

  const [formData, setFormData] = useState(() => {
    return {
      brand_id: data.parsed.brand_id || '',
      gender: data.parsed.gender || '',
      material_ids: data.parsed.material_ids || [],
      product_type: data.parsed.product_type || '',
      base_name: data.parsed.base_name || '',
      category_id: matchedCat ? matchedCat.id : '',
      category_slug: data.parsed.category_slug || '',
      description: data.parsed.description || '',
      keywords: data.parsed.keywords || '',
      base_article_code: data.parsed.base_article_code || '',
      variants: (data.uniqueVariants || []).map(uv => {
        const aiVariant = data.parsed.variants?.find(ai => ai.article_id === uv.article_id);
        
        let colorId = '';
        let sizeId = '';
        if (aiVariant?.color_ua) {
          const foundColor = colors.find(c => c.name.toLowerCase() === aiVariant.color_ua.toLowerCase());
          if (foundColor) colorId = foundColor.id;
        }
        if (aiVariant?.size) {
          const foundSize = sizes.find(s => s.name.toLowerCase() === aiVariant.size.toLowerCase());
          if (foundSize) sizeId = foundSize.id;
        }
        
        return {
          article_id: uv.article_id,
          text_name: uv.text_name || '',
          color_id: colorId,
          size_id: sizeId
        };
      })
    };
  });

  const [saveMode, setSaveMode] = useState(data.autoGroup ? 'existing' : 'new'); // 'new' | 'existing'
  const [selectedProductId, setSelectedGroupId] = useState(data.autoGroup ? data.autoGroup.id : '');

  // Quick Add states
  const [quickAddType, setQuickAddType] = useState(null); // 'brand', 'color', 'size', 'material'
  const [quickAddVariantId, setQuickAddVariantId] = useState(null); // Для розмірів і кольорів
  const [quickAddData, setQuickAddData] = useState({});
  const [isQuickAdding, setIsQuickAdding] = useState(false);

  const openQuickAdd = (type, variantId = null) => {
    setQuickAddType(type);
    setQuickAddVariantId(variantId);
    if (type === 'brand') setQuickAddData({ name: '', name_cyrillic: '' });
    if (type === 'color') setQuickAddData({ name: '', hex: '#ffffff' });
    if (type === 'size') setQuickAddData({ name: '', size_type: 'standard', sort_order: 0 });
    if (type === 'material') setQuickAddData({ name: '', sort_order: 0 });
  };

  const handleQuickAddSave = async () => {
    if (quickAddType === 'brand' && !quickAddData.name?.trim()) return alert('Введіть оригінальну назву бренду');
    if (quickAddType === 'color' && !quickAddData.name?.trim()) return alert('Введіть назву кольору');
    if (quickAddType === 'size' && !quickAddData.name?.trim()) return alert('Введіть значення розміру');
    if (quickAddType === 'material' && !quickAddData.name?.trim()) return alert('Введіть назву матеріалу');

    setIsQuickAdding(true);
    try {
      let payload = { ...quickAddData, name: quickAddData.name.trim() };
      if (quickAddType === 'brand') {
        payload = {
          name: quickAddData.name.trim(),
          name_cyrillic: quickAddData.name_cyrillic?.trim() || null,
          slug: generateSlug(quickAddData.name.trim()),
        };
      } else if (['color', 'size'].includes(quickAddType)) {
        payload.slug = generateSlug(payload.name);
      }

      const { data: newRow, error } = await supabase.from(quickAddType + 's').insert(payload).select('*').single();
      if (error) throw error;
      
      await reloadDicts();
      
      if (quickAddType === 'brand') setFormData(prev => ({...prev, brand_id: newRow.id}));
      if (quickAddType === 'material') setFormData(prev => ({...prev, material_ids: [...prev.material_ids, newRow.id]}));
      
      if ((quickAddType === 'color' || quickAddType === 'size') && quickAddVariantId) {
        setFormData(prev => ({
          ...prev,
          variants: prev.variants.map(v => 
            v.article_id === quickAddVariantId 
              ? { ...v, [quickAddType === 'color' ? 'color_id' : 'size_id']: newRow.id }
              : v
          )
        }));
      }
      
      setQuickAddType(null);
      setQuickAddVariantId(null);
    } catch (err) {
      alert('Помилка додавання: ' + err.message);
    } finally {
      setIsQuickAdding(false);
    }
  };

  // Photo states
  const [selectedPhotos, setSelectedPhotos] = useState([]);
  const [photoPreviews, setPhotoPreviews] = useState([]);
  const [isSaving, setIsSaving] = useState(false);
  const fileInputRef = useRef(null);

  const previewUrlsRef = useRef(new Set());

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      // Cleanup all remaining blob URLs only on unmount
      urls.forEach(url => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  const handlePhotoSelect = (e) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const files = Array.from(e.target.files);

    setSelectedPhotos(prev => [...prev, ...files]);

    const newPreviews = files.map(file => {
      const url = URL.createObjectURL(file);
      previewUrlsRef.current.add(url);
      return { file, url };
    });
    setPhotoPreviews(prev => [...prev, ...newPreviews]);

    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removePhoto = (indexToRemove) => {
    setPhotoPreviews(prev => {
      const target = prev[indexToRemove];
      if (target) {
        URL.revokeObjectURL(target.url);
        previewUrlsRef.current.delete(target.url);
      }
      return prev.filter((_, idx) => idx !== indexToRemove);
    });
    setSelectedPhotos(prev => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const confidence = data.parsed.confidence != null
    ? Math.round(data.parsed.confidence * 100)
    : null;

  const handleChange = (e) => {
    setFormData(prev => ({ ...prev, [e.target.name]: e.target.value }));
  };

  return (
    <div className="fixed inset-0 bg-overlay z-50 flex items-center justify-center p-2 sm:p-4 overflow-hidden">
      <div className="bg-surface rounded-md shadow-xl w-full max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden border border-border/30 text-text">
        <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-border/20 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-lg sm:text-xl font-serif text-text">
              {isManual ? 'Заповніть дані товару вручну' : 'Перевірте результат ШІ'}
            </h2>
            <button
              type="button"
              onClick={onCancel}
              disabled={isSaving}
              aria-label="Закрити"
              className="text-text-light hover:text-text p-1 rounded hover:bg-surface-muted transition-colors shrink-0"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="mt-2.5 p-2.5 sm:p-3 bg-surface-muted/40 border border-border/30 rounded text-xs sm:text-sm text-text">
            <p className="break-words line-clamp-2">
              <span className="font-medium text-text-light">Оригінал:</span>{' '}
              <span className="font-semibold cursor-help" title={data.article.text_name}>{data.article.text_name}</span>
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-0.5">
              <span>
                <span className="font-medium text-text-light">Код:</span> {data.article.code}
              </span>
              {data.autoGroup && (
                <span className="text-success font-medium">Знайдено існуючий товар за артикулом!</span>
              )}
            </div>
          </div>
        </div>

        <div className="p-4 sm:p-6 overflow-y-auto flex-1 min-h-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="block text-xs font-medium text-text-light">Бренд</label>
                <button onClick={() => openQuickAdd('brand')} className="text-xs text-primary font-medium hover:underline">+ Створити</button>
              </div>
              <select name="brand_id" value={formData.brand_id} onChange={handleChange}
                className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text">
                <option value="">— Оберіть або залиште порожнім —</option>
                {brands.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.name}{b.name_cyrillic ? ` (${b.name_cyrillic})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-text-light mb-1">Для кого</label>
              <select name="gender" value={formData.gender} onChange={handleChange}
                className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text">
                <option value="">— Оберіть —</option>
                <option value="women">Жінки</option>
                <option value="men">Чоловіки</option>
                <option value="kids">Діти</option>
                <option value="unisex">Унісекс</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-text-light mb-1">Тип товару</label>
              <input type="text" name="product_type" value={formData.product_type} onChange={handleChange} className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:border-primary focus:outline-none bg-background text-text" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-text-light mb-1">Назва товару (base_name)</label>
              <input type="text" name="base_name" value={formData.base_name} onChange={handleChange} className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:border-primary focus:outline-none bg-background text-text" />
            </div>
            {formData.variants && formData.variants.length > 0 && (
              <div className="sm:col-span-2 mt-4 mb-2">
                <label className="block text-xs font-medium text-text-light mb-2">Варіанти (Артикули)</label>
                <div className="max-h-60 overflow-y-auto border border-border/30 rounded">
                  <table className="w-full text-left text-sm whitespace-nowrap">
                    <thead className="bg-surface-muted/60 text-xs text-text-light uppercase sticky top-0 z-10 border-b border-border/20">
                      <tr>
                        <th className="px-3 py-2 font-medium w-20">ID</th>
                        <th className="px-3 py-2 font-medium min-w-[20rem]">Оригінальна назва</th>
                        <th className="px-3 py-2 font-medium">Розмір</th>
                        <th className="px-3 py-2 font-medium">Колір</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/20 text-text">
                      {formData.variants.map((v, i) => (
                        <tr key={v.article_id} className="hover:bg-surface-muted/20">
                          <td className="px-3 py-1.5 align-middle text-text-light font-mono text-xs">{v.article_id}</td>
                          <td className="px-3 py-1.5 align-middle text-xs break-words max-w-sm" title={v.text_name}>
                            <div className="line-clamp-2 hover:line-clamp-none transition-all cursor-pointer font-medium text-text" title={v.text_name}>
                              {v.text_name}
                            </div>
                          </td>
                          <td className="px-3 py-1.5 align-middle">
                            <div className="flex items-center gap-2">
                              <select 
                                value={v.size_id || ''} 
                                onChange={(e) => {
                                  const nextSizeId = e.target.value ? parseInt(e.target.value, 10) : null;
                                  setFormData(prev => ({
                                    ...prev,
                                    variants: prev.variants.map((item, idx) => idx === i ? { ...item, size_id: nextSizeId } : item)
                                  }));
                                }}
                                className="w-full border border-border/40 rounded px-2 py-1 text-xs focus:outline-none focus:border-primary bg-background text-text"
                              >
                                <option value="">-- Оберіть --</option>
                                {sizes.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                              </select>
                              <button onClick={() => openQuickAdd('size', v.article_id)} className="text-xs text-primary font-medium whitespace-nowrap hover:underline">+ Ств.</button>
                            </div>
                          </td>
                          <td className="px-3 py-1.5 align-middle">
                            <div className="flex items-center gap-2">
                              <select 
                                value={v.color_id || ''} 
                                onChange={(e) => {
                                  const nextColorId = e.target.value ? parseInt(e.target.value, 10) : null;
                                  setFormData(prev => ({
                                    ...prev,
                                    variants: prev.variants.map((item, idx) => idx === i ? { ...item, color_id: nextColorId } : item)
                                  }));
                                }}
                                className="w-full border border-border/40 rounded px-2 py-1 text-xs focus:outline-none focus:border-primary bg-background text-text"
                              >
                                <option value="">-- Оберіть --</option>
                                {colors.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                              </select>
                              <button onClick={() => openQuickAdd('color', v.article_id)} className="text-xs text-primary font-medium whitespace-nowrap hover:underline">+ Ств.</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-text-light mb-1">Категорія</label>
              <select name="category_id" value={formData.category_id} onChange={handleChange} className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:border-primary focus:outline-none bg-background text-text">
                <option value="">-- Оберіть категорію --</option>
                {groupedCategories.map(group => (
                  <optgroup key={group.id} label={getName(group)}>
                    {group.children.map(sub => (
                      <option key={sub.id} value={sub.id}>{getName(sub)}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <div className="flex justify-between items-center mb-2">
                <label className="block text-xs font-medium text-text-light">Матеріали</label>
                <button onClick={() => openQuickAdd('material')} className="text-xs text-primary font-medium hover:underline">+ Створити</button>
              </div>
              <div className="flex flex-wrap gap-2">
                {materials.map(m => (
                  <label key={m.id} className={`flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs cursor-pointer transition-colors ${
                    formData.material_ids.includes(m.id)
                      ? 'bg-primary text-on-primary border-primary shadow-sm'
                      : 'bg-surface text-text-light border-border/30 hover:border-border'
                  }`}>
                    <input
                      type="checkbox"
                      className="hidden"
                      checked={formData.material_ids.includes(m.id)}
                      onChange={() => {
                        setFormData(prev => ({
                          ...prev,
                          material_ids: prev.material_ids.includes(m.id)
                            ? prev.material_ids.filter(id => id !== m.id)
                            : [...prev.material_ids, m.id]
                        }));
                      }}
                    />
                    {m.name}
                  </label>
                ))}
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-text-light mb-1">Опис товару (ШІ)</label>
              <textarea
                name="description"
                value={formData.description}
                onChange={handleChange}
                rows="3"
                className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:border-primary focus:outline-none bg-background text-text resize-y"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-text-light mb-1">
                Ключові слова для пошуку
              </label>
              <input
                type="text"
                name="keywords"
                value={formData.keywords}
                onChange={handleChange}
                placeholder="труси, нижня білизна, чоловічі, бавовна..."
                className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:border-primary focus:outline-none bg-background text-text"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-text-light mb-2">Фотографії</label>
              <div className="flex flex-wrap gap-4">
                {photoPreviews.map((p, idx) => (
                  <div key={idx} className="relative w-20 h-20 border border-border/30 rounded overflow-hidden">
                    <img src={p.url} alt="preview" className="w-full h-full object-cover" />
                    <button onClick={() => removePhoto(idx)} className="absolute top-0 right-0 bg-danger text-white p-0.5 rounded-bl">×</button>
                  </div>
                ))}
                <button
                  onClick={() => fileInputRef.current.click()}
                  className="w-20 h-20 border-2 border-dashed border-border/40 rounded flex items-center justify-center text-text-light hover:border-primary hover:text-primary transition-colors text-xl"
                >+</button>
                <input type="file" multiple accept={ALLOWED_IMAGE_ACCEPT} className="hidden" ref={fileInputRef} onChange={handlePhotoSelect} />
              </div>
            </div>
          </div>

          {confidence != null && (
            <div className="mb-8">
              <div className="flex justify-between text-xs text-text-light mb-1">
                <span>Впевненість ШІ</span>
                <span className="font-medium text-text">{confidence}%</span>
              </div>
              <div className="w-full bg-surface-muted rounded-full h-1.5 overflow-hidden">
                <div className={`h-1.5 rounded-full ${confidence > 80 ? 'bg-success' : confidence > 50 ? 'bg-border' : 'bg-danger'}`} style={{ width: `${confidence}%` }}></div>
              </div>
            </div>
          )}

          <div className="border-t border-border/20 pt-6">
            <div className="flex gap-6 mb-4">
              <label className="flex items-center gap-2 text-sm font-medium cursor-pointer text-text">
                <input type="radio" name="saveMode" value="new" checked={saveMode === 'new'} onChange={() => setSaveMode('new')} className="accent-[var(--color-primary)]" />
                Створити новий товар
              </label>
              <label className="flex items-center gap-2 text-sm font-medium cursor-pointer text-text">
                <input type="radio" name="saveMode" value="existing" checked={saveMode === 'existing'} onChange={() => setSaveMode('existing')} className="accent-[var(--color-primary)]" />
                Додати до існуючого товару
              </label>
            </div>

            {saveMode === 'existing' && (
              <div className="bg-surface-muted/30 p-4 rounded border border-border/30">
                <label className="block text-xs font-medium text-text-light mb-1">Шукати товар</label>
                <GroupCombobox
                  initialName={data.autoGroup ? data.autoGroup.name : ''}
                  onChange={setSelectedGroupId}
                  onSelectNew={(newGroupName) => {
                    setSaveMode('new');
                    setFormData(prev => ({ ...prev, base_name: newGroupName }));
                  }}
                />
              </div>
            )}
          </div>
        </div>

        <div className="px-4 py-3 sm:px-6 border-t border-border/20 bg-surface-muted/30 flex justify-end gap-3 shrink-0">
          <button
            onClick={onCancel}
            disabled={isSaving}
            className="px-4 py-2 border border-border/40 rounded text-sm font-medium text-text hover:bg-surface disabled:opacity-50 transition-colors"
          >
            Скасувати
          </button>
          <button
            onClick={async () => {
              setIsSaving(true);
              await onSave(formData, saveMode, selectedProductId, selectedPhotos);
              setIsSaving(false);
            }}
            disabled={isSaving || (saveMode === 'existing' && !selectedProductId)}
            className="px-4 py-2 bg-primary text-on-primary rounded text-sm font-medium hover:bg-primary-hover disabled:opacity-50 flex items-center gap-2 transition-colors min-w-[180px] justify-center shadow-sm"
          >
            {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
            {isSaving ? 'Завантаження...' : 'Підтвердити і зберегти'}
          </button>
        </div>
      </div>

      {quickAddType && (
        <div className="fixed inset-0 bg-overlay z-[60] flex items-center justify-center p-2 sm:p-4 overflow-hidden">
          <div className="bg-surface rounded-md shadow-xl w-full max-w-sm max-h-[90dvh] flex flex-col overflow-hidden border border-border/30 text-text">
            <div className="px-5 py-3.5 border-b border-border/20 shrink-0 flex justify-between items-center">
              <h3 className="text-lg font-serif font-medium text-text">
                Додати {quickAddType === 'brand' ? 'бренд' : quickAddType === 'color' ? 'колір' : quickAddType === 'size' ? 'розмір' : 'матеріал'}
              </h3>
              <button type="button" onClick={() => setQuickAddType(null)} className="text-text-light hover:text-text">
                <X className="h-5 w-5" />
              </button>
            </div>
            
            <div className="p-5 overflow-y-auto flex-1 min-h-0 space-y-3">
              {quickAddType === 'brand' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-text-light mb-1">Оригінальна назва</label>
                    <input
                      type="text"
                      placeholder="Напр.: Marc & André, Jadea"
                      value={quickAddData.name || ''}
                      onChange={e => setQuickAddData({ ...quickAddData, name: e.target.value })}
                      className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:border-primary focus:outline-none bg-background text-text"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-text-light mb-1">Кирилицею (для пошуку)</label>
                    <input
                      type="text"
                      placeholder="Напр.: Марк Андре, Джадеа"
                      value={quickAddData.name_cyrillic || ''}
                      onChange={e => setQuickAddData({ ...quickAddData, name_cyrillic: e.target.value })}
                      className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:border-primary focus:outline-none bg-background text-text"
                    />
                  </div>
                </>
              )}
              {(quickAddType === 'color' || quickAddType === 'material') && (
                <div>
                  <label className="block text-xs font-medium text-text-light mb-1">Назва</label>
                  <input type="text" value={quickAddData.name || ''} 
                    onChange={e => setQuickAddData({...quickAddData, name: e.target.value})}
                    className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:border-primary focus:outline-none bg-background text-text" />
                </div>
              )}
              {quickAddType === 'size' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-text-light mb-1">Значення</label>
                    <input type="text" value={quickAddData.name} onChange={e => setQuickAddData({...quickAddData, name: e.target.value})} className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-text-light mb-1">Тип розміру</label>
                    <select value={quickAddData.size_type} onChange={e => setQuickAddData({...quickAddData, size_type: e.target.value})} className="w-full border border-border/40 rounded px-3 py-2 text-sm bg-background text-text focus:outline-none focus:border-primary">
                      <option value="standard">Стандартний</option>
                      <option value="numeric">Числовий</option>
                      <option value="bra">Бюстгальтер</option>
                      <option value="combined">Комбінований</option>
                      <option value="kids">Дитячий</option>
                    </select>
                  </div>
                </>
              )}
              {quickAddType === 'color' && (
                <div>
                  <label className="block text-xs font-medium text-text-light mb-1">HEX-код</label>
                  <div className="flex gap-2">
                    <input type="color" value={quickAddData.hex} onChange={e => setQuickAddData({...quickAddData, hex: e.target.value})} className="h-9 w-9 p-0 border border-border/30 rounded cursor-pointer" />
                    <input type="text" value={quickAddData.hex} onChange={e => setQuickAddData({...quickAddData, hex: e.target.value})} className="flex-1 border border-border/40 rounded px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text" />
                  </div>
                </div>
              )}
              {(quickAddType === 'size' || quickAddType === 'material') && (
                <div>
                  <label className="block text-xs font-medium text-text-light mb-1">Сортування (0=найвище)</label>
                  <input type="number" value={quickAddData.sort_order} onChange={e => setQuickAddData({...quickAddData, sort_order: parseInt(e.target.value)||0})} className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text" />
                </div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-border/20 bg-surface-muted/30 flex justify-end gap-3 shrink-0">
              <button onClick={() => setQuickAddType(null)} className="px-4 py-2 border border-border/40 rounded text-sm text-text hover:bg-surface-muted transition-colors">Скасувати</button>
              <button onClick={handleQuickAddSave} disabled={isQuickAdding} className="px-4 py-2 bg-primary text-on-primary rounded text-sm font-medium hover:bg-primary-hover disabled:opacity-50 transition-colors shadow-sm">
                {isQuickAdding ? 'Збереження...' : 'Додати'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

function GroupCombobox({ initialName, onChange, onSelectNew }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [isOpen, setIsOpen] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [selectedName, setSelectedName] = useState(initialName || '');
  const containerRef = useRef(null);

  useEffect(() => {
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const timer = setTimeout(async () => {
      const safeQuery = query.replace(/[,%()\\.*]/g, '').trim();
      if (!safeQuery) {
        if (active) setResults([]);
        return;
      }
      setIsSearching(true);
      const { data, error } = await supabase
        .from('products')
        .select('id, name, base_article_code')
        .or(`name.ilike.%${safeQuery}%,base_article_code.ilike.%${safeQuery}%`)
        .limit(10);

      if (!active) return;
      if (error) {
        console.error('Error searching existing products:', error);
        setResults([]);
      } else {
        setResults(data || []);
      }
      setIsSearching(false);
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, isOpen]);

  return (
    <div ref={containerRef} className="relative">
      <input
        type="text"
        placeholder="Пошук за назвою або кодом товару..."
        value={isOpen ? query : selectedName}
        onChange={(e) => {
          setQuery(e.target.value);
          setIsOpen(true);
          onChange(''); // Reset selected id when typing
        }}
        onFocus={() => {
          setIsOpen(true);
          setQuery('');
        }}
        className="w-full border border-border/40 rounded px-3 py-2 text-sm focus:border-primary focus:outline-none bg-background text-text"
      />
      {isOpen && (
        <div className="absolute z-10 w-full mt-1 bg-surface border border-border/30 rounded-md shadow-lg max-h-60 overflow-y-auto">
          {isSearching ? (
            <div className="p-3 text-sm text-text-light text-center flex items-center justify-center gap-2">
              <Loader2 className="animate-spin text-primary h-4 w-4" /> Пошук...
            </div>
          ) : (
            <>
              {results.map(g => (
                <div
                  key={g.id}
                  onClick={() => {
                    onChange(g.id);
                    setSelectedName(g.name);
                    setIsOpen(false);
                  }}
                  className="px-3 py-2 text-sm cursor-pointer hover:bg-surface-muted/40 border-b border-border/20 last:border-0"
                >
                  <div className="font-medium text-text">{g.name}</div>
                  {g.base_article_code && <div className="text-xs text-text-light">Код: {g.base_article_code}</div>}
                </div>
              ))}

              <div
                onClick={() => {
                  setIsOpen(false);
                  onSelectNew(query);
                }}
                className="px-3 py-2 text-sm cursor-pointer hover:bg-surface-muted/40 text-primary font-medium"
              >
                + Створити нову картку товару: "{query || 'Без назви'}"
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function generateSlug(text) {
  if (!text) return '';
  const ukr = {
    'а':'a','б':'b','в':'v','г':'h','ґ':'g','д':'d','е':'e','є':'ye','ж':'zh','з':'z','и':'y','і':'i','ї':'yi','й':'y',
    'к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'kh','ц':'ts','ч':'ch',
    'ш':'sh','щ':'shch','ю':'yu','я':'ya','ь':''
  };
  return text
    .toLowerCase()
    .split('')
    .map(char => ukr[char] || char)
    .join('')
    .replace(/[^a-z0-9-_ ]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}
