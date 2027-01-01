-- ============================================================================
-- 1. Додаємо колонку name_cyrillic (назва бренду кирилицею для пошуку) у public.brands
-- 2. Очищаємо наявні бренди (оригінальна назва в name + кириличні варіанти в name_cyrillic)
-- 3. Приводимо наявні назви товарів, бренди та ключові слова до єдиного бутикового стандарту
-- ============================================================================

-- 1. Колонка кириличної назви бренду + триграмні індекси для швидкого пошуку
ALTER TABLE public.brands
  ADD COLUMN IF NOT EXISTS name_cyrillic text;

CREATE INDEX IF NOT EXISTS brands_name_trgm_idx
  ON public.brands USING gin (name extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS brands_name_cyrillic_trgm_idx
  ON public.brands USING gin (name_cyrillic extensions.gin_trgm_ops);

-- 2. Оновлюємо наявні бренди: чиста оригінальна назва + кирилиця для пошуку
UPDATE public.brands SET name = 'Eldar',         name_cyrillic = 'Ельдар, Елдар'               WHERE id = 9;
UPDATE public.brands SET name = 'Enrico Coveri', name_cyrillic = 'Енріко Ковері'               WHERE id = 12;
UPDATE public.brands SET name = 'Janira',        name_cyrillic = 'Жаніра, Ханіра, Джаніра'     WHERE id = 13;
UPDATE public.brands SET name = 'Marc & André',  name_cyrillic = 'Марк Андре, Марк і Андре'    WHERE id = 14;
UPDATE public.brands SET name = 'Aruelle',       name_cyrillic = 'Аруель, Аруеллє'             WHERE id = 15;
UPDATE public.brands SET name = 'Impetus',       name_cyrillic = 'Імпетус'                     WHERE id = 16;
UPDATE public.brands SET name = 'Key',           name_cyrillic = 'Кей'                         WHERE id = 17;
UPDATE public.brands SET name = 'Jadea',         name_cyrillic = 'Джадеа, Жадеа'               WHERE id = 18;

-- 3. Оновлюємо наявні картки товарів у єдиному бутиковому стилі
--    (бренд виводиться окремим дрібним рядком, тому не дублюється в назві)

-- id = 3: EB1002 Boxer Enrico Coveri
UPDATE public.products
SET
  name = 'Чоловічі труси-боксери EB1002',
  base_article_code = 'EB1002',
  brand_id = 12,
  keywords = 'чоловічі труси, боксери, бавовна, чоловіча білизна, Enrico Coveri, Енріко Ковері, EB1002'
WHERE id = 3;

-- id = 4: L1720-Z-HRB МАРК АНДРЕ КУПАЛЬНИК НИЗ
UPDATE public.products
SET
  name = 'Жіночі плавки для купальника L1720',
  brand_id = 14,
  keywords = 'жіночий купальник, плавки, низ купальника, пляжний одяг, Marc & André, Марк Андре, L1720'
WHERE id = 4;

-- id = 10: L1705-Y-672 МАРК АНДРЕ КУПАЛЬНИК
UPDATE public.products
SET
  name = 'Жіночий купальник L1705',
  brand_id = 14,
  keywords = 'жіночий купальник, пляжний одяг, купальник з чашкою, Marc & André, Марк Андре, L1705'
WHERE id = 10;

-- id = 11: 010/536 Pantalone JADEA
UPDATE public.products
SET
  name = 'Жіночі бавовняні трусики-шортики 536',
  brand_id = 18,
  category_id = COALESCE(category_id, 4),
  keywords = 'жіночі труси, шортики, панталони, бавовна, жіноча білизна, Jadea, Джадеа, 536'
WHERE id = 11;

-- id = 12: ET1002 МАЙКА ENRICO COVERI
UPDATE public.products
SET
  name = 'Чоловіча класична майка ET1002',
  base_article_code = 'ET1002',
  brand_id = 12,
  keywords = 'чоловіча майка, бавовна, базова майка, чоловіча білизна, Enrico Coveri, Енріко Ковері, ET1002'
WHERE id = 12;

-- id = 13: 503 SLIP JADEA
UPDATE public.products
SET
  name = 'Жіночі бавовняні трусики-сліпи 503',
  brand_id = 18,
  keywords = 'жіночі труси, трусики-сліпи, сліпи, бавовна, жіноча білизна, Jadea, Джадеа, 503'
WHERE id = 13;

-- id = 14: ET1000 ФУТБОЛКА-O ENRICO COVERI
UPDATE public.products
SET
  name = 'Чоловіча футболка з круглим вирізом ET1000',
  brand_id = 12,
  keywords = 'чоловіча футболка, бавовна, кругла горловина, базовий одяг, Enrico Coveri, Енріко Ковері, ET1000'
WHERE id = 14;

-- id = 15: ET1001 ФУТБОЛКА-V ENRICO COVERI
UPDATE public.products
SET
  name = 'Чоловіча футболка з V-подібним вирізом ET1001',
  brand_id = 12,
  keywords = 'чоловіча футболка, V-виріз, бавовна, базовий одяг, Enrico Coveri, Енріко Ковері, ET1001'
WHERE id = 15;

-- id = 16: неактивна чернетка ET1000
UPDATE public.products
SET
  name = 'Чоловіча футболка з круглим вирізом ET1000 (чернетка)'
WHERE id = 16 AND is_active = false;
