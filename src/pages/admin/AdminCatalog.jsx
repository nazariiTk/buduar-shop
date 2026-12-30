import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { uploadProductImage, deleteProductImage, buildSafeImagePath, ALLOWED_IMAGE_ACCEPT } from '../../services/storage.service';
import { Loader2, Edit, Image as ImageIcon, X, Plus, Trash2, Star, Layers, Percent } from 'lucide-react';
import {
  getName,
  formatPrice,
  getActiveDiscountPercent,
  isDiscountExpired,
  formatDiscountEndDate,
  toDateInputValue,
  endOfLocalDayIso,
} from '../../utils/format';
import DiscountModal from '../../components/admin/DiscountModal';

export default function AdminCatalog() {
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);

  // Categories
  const [categories, setCategories] = useState([]);
  const [groupedCategories, setGroupedCategories] = useState([]);

  // Modals state
  const [editGroup, setEditGroup] = useState(null); // { id, name, description, category_id, is_active }
  const [photoGroup, setPhotoGroup] = useState(null); // The whole group object
  const [variantsGroup, setVariantsGroup] = useState(null);
  const [discountTarget, setDiscountTarget] = useState(null); // { mode: 'single' | 'bulk', product?, ids? }
  const [selectedIds, setSelectedIds] = useState(() => new Set());

  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef(null);

  // Dictionaries
  const [brands, setBrands] = useState([]);
  const [colors, setColors] = useState([]);
  const [sizes, setSizes] = useState([]);
  const [, setMaterials] = useState([]);

  async function loadDicts() {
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
  }

  async function fetchCategories() {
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

  async function fetchData() {
    setLoading(true);
    const { data, error } = await supabase
      .from('products')
      .select(`
        *,
        product_photos(id, url, is_main, sort_order),
        product_skus(id, article_id, is_main, color_id, size_id)
      `)
      .order('created_at', { ascending: false });
    
    if (!error && data) {
      setGroups(data);
    }
    setLoading(false);
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchData();
      void fetchCategories();
      void loadDicts();
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const toggleActive = async (group) => {
    const { error } = await supabase
      .from('products')
      .update({ is_active: !group.is_active })
      .eq('id', group.id);
      
    if (error) {
      alert('Помилка зміни статусу: ' + error.message);
      return;
    }
    setGroups(prev => prev.map(g => g.id === group.id ? { ...g, is_active: !group.is_active } : g));
  };

  const getMainPhoto = (photos) => {
    if (!photos || photos.length === 0) return null;
    const main = photos.find(p => p.is_main);
    return main ? main.url : photos[0].url;
  };

  const handleEditChange = (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setEditGroup(prev => ({ ...prev, [e.target.name]: value }));
  };

  const saveEditGroup = async () => {
    setSaving(true);
    const pct = Math.min(90, Math.max(0, Math.round(Number(editGroup.discount_percent) || 0)));
    const endsAt = pct > 0 && editGroup.discount_ends_at_date
      ? endOfLocalDayIso(editGroup.discount_ends_at_date)
      : null;

    const payload = {
      name: editGroup.name,
      description: editGroup.description,
      category_id: editGroup.category_id || null,
      keywords: editGroup.keywords || null,
      is_active: editGroup.is_active,
      brand_id: editGroup.brand_id || null,
      gender: editGroup.gender || null,
      care_instructions: editGroup.care_instructions || null,
      discount_percent: pct,
      discount_ends_at: endsAt,
    };

    const { error } = await supabase
      .from('products')
      .update(payload)
      .eq('id', editGroup.id);

    if (!error) {
      setGroups(prev => prev.map(g => g.id === editGroup.id ? { ...g, ...payload } : g));
      setEditGroup(null);
    } else {
      alert("Помилка збереження: " + error.message);
    }
    setSaving(false);
  };

  const toggleSelect = (id) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === groups.length && groups.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(groups.map(g => g.id)));
    }
  };

  const applyDiscountToIds = async (ids, { discount_percent, discount_ends_at }, clearSelection = false) => {
    if (!ids || ids.length === 0) return;
    setSaving(true);
    const { error } = await supabase
      .from('products')
      .update({ discount_percent, discount_ends_at })
      .in('id', ids);

    if (error) {
      alert('Помилка оновлення знижки: ' + error.message);
    } else {
      const idSet = new Set(ids);
      setGroups(prev => prev.map(g => (
        idSet.has(g.id)
          ? { ...g, discount_percent, discount_ends_at }
          : g
      )));
      const shouldClear = clearSelection || discountTarget?.mode === 'bulk';
      setDiscountTarget(null);
      if (shouldClear) {
        setSelectedIds(new Set());
      }
    }
    setSaving(false);
  };

  // PHOTOS LOGIC
  const handleUploadPhotos = async (e) => {
    if (!e.target.files || e.target.files.length === 0) return;
    setSaving(true);
    const uploadedPaths = [];
    try {
      const files = Array.from(e.target.files);
      const hasMain = photoGroup.product_photos.some(p => p.is_main);
      const newPhotos = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const isFirstNew = i === 0 && !hasMain;

        const path = buildSafeImagePath(photoGroup.id, file);
        const url = await uploadProductImage(file, path);
        uploadedPaths.push(path);
        const { data, error } = await supabase
          .from('product_photos')
          .insert({
            product_id: photoGroup.id,
            url,
            is_main: isFirstNew,
            sort_order: photoGroup.product_photos.length + i
          })
          .select()
          .single();

        if (error) throw error;
        if (data) newPhotos.push(data);
      }

      const updatedGroup = {
        ...photoGroup,
        product_photos: [...photoGroup.product_photos, ...newPhotos]
      };
      setPhotoGroup(updatedGroup);
      setGroups(prev => prev.map(g => g.id === updatedGroup.id ? updatedGroup : g));
    } catch (err) {
      if (uploadedPaths.length > 0) {
        try {
          await supabase.storage.from('products').remove(uploadedPaths);
        } catch (cleanupErr) {
          console.error('Failed to rollback uploaded photos:', cleanupErr);
        }
      }
      alert(`Помилка завантаження фото: ${err.message}`);
    } finally {
      setSaving(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSetMainPhoto = async (photoId) => {
    setSaving(true);
    try {
      const { error: resetError } = await supabase
        .from('product_photos')
        .update({ is_main: false })
        .eq('product_id', photoGroup.id);
      if (resetError) throw resetError;

      const { error: setMainError } = await supabase
        .from('product_photos')
        .update({ is_main: true })
        .eq('id', photoId);
      if (setMainError) throw setMainError;

      const updatedPhotos = photoGroup.product_photos.map(p => ({
        ...p,
        is_main: p.id === photoId
      }));

      const updatedGroup = { ...photoGroup, product_photos: updatedPhotos };
      setPhotoGroup(updatedGroup);
      setGroups(prev => prev.map(g => g.id === updatedGroup.id ? updatedGroup : g));
    } catch (err) {
      alert(`Помилка зміни головного фото: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePhoto = async (photo) => {
    if (!window.confirm('Видалити це фото?')) return;
    setSaving(true);
    
    try {
      // 1. Видаляємо запис з БД першим, щоб не залишати биті посилання
      const { error: deleteError } = await supabase
        .from('product_photos')
        .delete()
        .eq('id', photo.id);
      if (deleteError) throw deleteError;

      // 2. Видаляємо файл зі Storage (ігноруємо помилку, якщо файлу вже немає)
      try {
        const parsedPath = new URL(photo.url).pathname.split('/products/')[1];
        if (parsedPath) {
          await deleteProductImage(decodeURIComponent(parsedPath));
        }
      } catch (storageErr) {
        console.warn('Could not delete storage object:', storageErr);
      }
      
      let updatedPhotos = photoGroup.product_photos.filter(p => p.id !== photo.id);

      // 3. Якщо видалено головне фото — призначаємо перше доступне головним
      if (photo.is_main && updatedPhotos.length > 0) {
        const nextMainId = updatedPhotos[0].id;
        const { error: mainErr } = await supabase
          .from('product_photos')
          .update({ is_main: true })
          .eq('id', nextMainId);
        if (!mainErr) {
          updatedPhotos = updatedPhotos.map(p => ({ ...p, is_main: p.id === nextMainId }));
        }
      }

      const updatedGroup = { ...photoGroup, product_photos: updatedPhotos };
      setPhotoGroup(updatedGroup);
      setGroups(prev => prev.map(g => g.id === updatedGroup.id ? updatedGroup : g));
    } catch (err) {
      alert("Помилка видалення: " + err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-6">
        <h1 className="text-3xl font-serif text-text">Каталог товарів</h1>
      </div>

      {selectedIds.size > 0 && (
        <div className="mb-4 px-4 py-3 bg-primary-light/60 border border-border/50 rounded-md flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm font-medium text-text">
            Обрано товарів: <strong>{selectedIds.size}</strong>
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDiscountTarget({ mode: 'bulk', ids: [...selectedIds] })}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-primary text-on-primary rounded text-sm font-medium hover:bg-primary-hover disabled:opacity-50 transition-colors"
            >
              <Percent className="h-4 w-4" />
              Призначити знижку
            </button>
            <button
              type="button"
              onClick={() => applyDiscountToIds([...selectedIds], { discount_percent: 0, discount_ends_at: null }, true)}
              disabled={saving}
              className="px-3 py-1.5 border border-danger/40 text-danger bg-surface rounded text-sm font-medium hover:bg-danger/10 disabled:opacity-50 transition-colors"
            >
              Прибрати знижку
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-3 py-1.5 text-sm text-text-light hover:text-text transition-colors"
            >
              Скасувати вибір
            </button>
          </div>
        </div>
      )}

      <div className="bg-surface rounded-md shadow-sm border border-border/30 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-border/20 text-text">
            <thead className="bg-surface-muted/60 border-b border-border/30">
              <tr>
                <th scope="col" className="px-4 py-3 w-10">
                  <input
                    type="checkbox"
                    aria-label="Обрати всі товари"
                    checked={groups.length > 0 && selectedIds.size === groups.length}
                    onChange={toggleSelectAll}
                    className="h-4 w-4 rounded border-border/40 accent-[var(--color-primary)] cursor-pointer"
                  />
                </th>
                <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-text-light uppercase tracking-wider w-16">Фото</th>
                <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-text-light uppercase tracking-wider">Назва</th>
                <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-text-light uppercase tracking-wider">Категорія</th>
                <th scope="col" className="px-4 py-3 text-center text-xs font-medium text-text-light uppercase tracking-wider">Знижка</th>
                <th scope="col" className="px-4 py-3 text-center text-xs font-medium text-text-light uppercase tracking-wider">Варіанти</th>
                <th scope="col" className="px-4 py-3 text-center text-xs font-medium text-text-light uppercase tracking-wider">Статус</th>
                <th scope="col" className="px-4 py-3 text-right text-xs font-medium text-text-light uppercase tracking-wider">Дії</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/20">
              {loading ? (
                <tr>
                  <td colSpan="8" className="px-6 py-12 text-center text-text-light">
                    <Loader2 className="animate-spin h-6 w-6 mx-auto text-primary" />
                  </td>
                </tr>
              ) : groups.length === 0 ? (
                <tr>
                  <td colSpan="8" className="px-6 py-8 text-center text-text-light font-medium">
                    Товарів не знайдено
                  </td>
                </tr>
              ) : (
                groups.map((group) => {
                  const mainPhoto = getMainPhoto(group.product_photos);
                  const catName = getName(categories.find(c => c.id === group.category_id))
                    || getName(categories.find(c => c.slug === group.category))
                    || 'Не вказано';
                  const activeDiscount = getActiveDiscountPercent(group);
                  const expired = isDiscountExpired(group);

                  return (
                    <tr key={group.id} className={`hover:bg-surface-muted/30 transition-colors ${selectedIds.has(group.id) ? 'bg-primary-light/25' : ''}`}>
                      <td className="px-4 py-4">
                        <input
                          type="checkbox"
                          aria-label={`Обрати ${group.name}`}
                          checked={selectedIds.has(group.id)}
                          onChange={() => toggleSelect(group.id)}
                          className="h-4 w-4 rounded border-border/40 accent-[var(--color-primary)] cursor-pointer"
                        />
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap">
                        <div className="h-12 w-12 rounded-md bg-surface-muted border border-border/30 overflow-hidden flex items-center justify-center">
                          {mainPhoto ? (
                            <img src={mainPhoto} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <ImageIcon className="h-5 w-5 text-text-light" />
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-4 max-w-xs md:max-w-md">
                        <div className="text-sm font-medium text-text truncate cursor-help" title={group.name}>{group.name}</div>
                        <div className="text-xs text-text-light">Код: {group.base_article_code || '—'}</div>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap">
                        <span className="px-2.5 py-0.5 inline-flex text-xs leading-5 font-semibold rounded-full bg-surface-muted text-text-light border border-border/20">
                          {catName}
                        </span>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap text-center">
                        <button
                          type="button"
                          onClick={() => setDiscountTarget({ mode: 'single', product: group })}
                          className="inline-flex flex-col items-center gap-0.5 group"
                          title="Налаштувати знижку"
                        >
                          {activeDiscount > 0 ? (
                            <>
                              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary text-on-primary group-hover:bg-primary-hover transition-colors">
                                -{activeDiscount}%
                              </span>
                              <span className="text-[11px] text-text-light">
                                {group.discount_ends_at ? `до ${formatDiscountEndDate(group.discount_ends_at, 'short')}` : 'безстр.'}
                              </span>
                            </>
                          ) : expired ? (
                            <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-surface-muted text-text-light border border-border/30 group-hover:border-primary">
                              заверш.
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-xs text-text-light hover:text-primary hover:bg-surface-muted transition-colors">
                              + Знижка
                            </span>
                          )}
                        </button>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap text-center text-sm text-text-light">
                        {group.product_skus ? group.product_skus.length : 0}
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap text-center">
                        <button
                          onClick={() => toggleActive(group)}
                          className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                            group.is_active
                              ? 'bg-success/15 text-success hover:bg-success/25'
                              : 'bg-danger/15 text-danger hover:bg-danger/25'
                          }`}
                        >
                          {group.is_active ? 'Активний' : 'Прихований'}
                        </button>
                      </td>
                      <td className="px-4 py-4 whitespace-nowrap text-right text-sm font-medium">
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={() => setEditGroup({
                              ...group,
                              discount_percent: group.discount_percent || 0,
                              discount_ends_at_date: toDateInputValue(group.discount_ends_at),
                            })}
                            className="text-text-light hover:text-primary p-1.5 border border-border/30 rounded bg-surface hover:bg-surface-muted transition-colors"
                            title="Редагувати"
                          >
                            <Edit className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => setPhotoGroup(group)}
                            className="text-text-light hover:text-primary p-1.5 border border-border/30 rounded bg-surface hover:bg-surface-muted transition-colors relative"
                            title="Фото"
                          >
                            <ImageIcon className="h-4 w-4" />
                            <span className="absolute -top-2 -right-2 bg-primary text-on-primary text-[10px] rounded-full h-4 w-4 flex items-center justify-center font-sans font-medium">
                              {group.product_photos?.length || 0}
                            </span>
                          </button>
                          <button
                            onClick={() => setVariantsGroup(group)}
                            className="text-text-light hover:text-primary p-1.5 border border-border/30 rounded bg-surface hover:bg-surface-muted transition-colors relative"
                            title="Варіанти"
                          >
                            <Layers className="h-4 w-4" />
                            <span className="absolute -top-2 -right-2 bg-primary text-on-primary text-[10px] rounded-full h-4 w-4 flex items-center justify-center font-sans font-medium">
                              {group.product_skus?.length || 0}
                            </span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* EDIT MODAL */}
      {editGroup && (
        <div className="fixed inset-0 bg-overlay z-50 flex items-center justify-center p-2 sm:p-4 overflow-hidden">
          <div className="bg-surface rounded-md shadow-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden border border-border/30 text-text">
            <div className="flex justify-between items-center px-4 py-3 sm:px-5 border-b border-border/20 shrink-0">
              <h3 className="text-lg font-serif font-medium text-text">Редагувати товар</h3>
              <button onClick={() => setEditGroup(null)} className="text-text-light hover:text-text p-1 rounded hover:bg-surface-muted transition-colors">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
              <div>
                <label className="block text-sm font-medium text-text-light mb-1">Назва товару</label>
                <input
                  type="text"
                  name="name"
                  value={editGroup.name || ''}
                  onChange={handleEditChange}
                  className="w-full border border-border/40 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-text-light mb-1">Категорія</label>
                <select
                  name="category_id"
                  value={editGroup.category_id || ''}
                  onChange={handleEditChange}
                  className="w-full border border-border/40 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text"
                >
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
              <div>
                <label className="block text-sm font-medium text-text-light mb-1">Бренд</label>
                <select
                  name="brand_id"
                  value={editGroup.brand_id || ''}
                  onChange={handleEditChange}
                  className="w-full border border-border/40 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text"
                >
                  <option value="">— Оберіть або залиште порожнім —</option>
                  {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-text-light mb-1">Для кого (Стать)</label>
                <select
                  name="gender"
                  value={editGroup.gender || ''}
                  onChange={handleEditChange}
                  className="w-full border border-border/40 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text"
                >
                  <option value="">— Оберіть —</option>
                  <option value="women">Жінки</option>
                  <option value="men">Чоловіки</option>
                  <option value="kids">Діти</option>
                  <option value="unisex">Унісекс</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-text-light mb-1">Опис</label>
                <textarea
                  name="description"
                  value={editGroup.description || ''}
                  onChange={handleEditChange}
                  rows="4"
                  className="w-full border border-border/40 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text"
                ></textarea>
              </div>
              <div>
                <label className="block text-sm font-medium text-text-light mb-1">Ключові слова (через кому)</label>
                <input
                  type="text"
                  name="keywords"
                  value={editGroup.keywords || ''}
                  onChange={handleEditChange}
                  placeholder="труси, нижня білизна, чоловічі, бавовна..."
                  className="w-full border border-border/40 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-text-light mb-1">Інструкція з догляду</label>
                <textarea
                  name="care_instructions"
                  value={editGroup.care_instructions || ''}
                  onChange={handleEditChange}
                  rows="3"
                  className="w-full border border-border/40 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text"
                ></textarea>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-surface-muted/40 border border-border/30 rounded-md">
                <div>
                  <label className="block text-xs font-medium text-text-light mb-1">Знижка (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="90"
                    name="discount_percent"
                    value={editGroup.discount_percent ?? 0}
                    onChange={handleEditChange}
                    className="w-full border border-border/40 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-text-light mb-1">Діє до (включно)</label>
                  <input
                    type="date"
                    name="discount_ends_at_date"
                    value={editGroup.discount_ends_at_date || ''}
                    onChange={handleEditChange}
                    className="w-full border border-border/40 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text"
                  />
                </div>
              </div>
              <div className="flex items-center">
                <input
                  type="checkbox"
                  id="is_active"
                  name="is_active"
                  checked={editGroup.is_active || false}
                  onChange={handleEditChange}
                  className="h-4 w-4 rounded border-border/40 text-primary accent-[var(--color-primary)]"
                />
                <label htmlFor="is_active" className="ml-2 block text-sm text-text">
                  Активний товар (відображається в каталозі)
                </label>
              </div>
            </div>
            <div className="bg-surface-muted/30 px-4 py-3 sm:px-5 border-t border-border/20 flex justify-end gap-3 shrink-0">
              <button
                onClick={() => setEditGroup(null)}
                className="px-4 py-2 border border-border/40 shadow-sm text-sm font-medium rounded-md text-text bg-surface hover:bg-surface-muted transition-colors"
              >
                Скасувати
              </button>
              <button
                onClick={saveEditGroup}
                disabled={saving}
                className="inline-flex items-center px-4 py-2 border border-transparent shadow-sm text-sm font-medium rounded-md text-on-primary bg-primary hover:bg-primary-hover focus:outline-none transition-colors"
              >
                {saving && <Loader2 className="animate-spin -ml-1 mr-2 h-4 w-4" />}
                Зберегти
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PHOTOS MODAL */}
      {photoGroup && (
        <div className="fixed inset-0 bg-overlay z-50 flex items-center justify-center p-2 sm:p-4 overflow-hidden">
          <div className="bg-surface rounded-md shadow-xl w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden border border-border/30 text-text">
            <div className="flex justify-between items-center px-4 py-3 sm:px-5 border-b border-border/20 shrink-0">
              <div>
                <h3 className="text-lg font-serif font-medium text-text">Фотографії товару</h3>
                <p className="text-sm text-text-light">{photoGroup.name}</p>
              </div>
              <button onClick={() => setPhotoGroup(null)} className="text-text-light hover:text-text">
                <X className="h-5 w-5" />
              </button>
            </div>
            
            <div className="p-4 sm:p-6 overflow-y-auto flex-1 min-h-0">
              <div className="flex justify-between items-center mb-4">
                <h4 className="text-sm font-medium text-text">Завантажені фотографії ({photoGroup.product_photos?.length || 0})</h4>
                <div>
                  <input 
                    type="file" 
                    multiple 
                    accept={ALLOWED_IMAGE_ACCEPT} 
                    className="hidden" 
                    ref={fileInputRef}
                    onChange={handleUploadPhotos}
                  />
                  <button 
                    onClick={() => fileInputRef.current?.click()}
                    disabled={saving}
                    className="inline-flex items-center px-3 py-1.5 border border-border/40 shadow-sm text-sm font-medium rounded-md text-text bg-surface hover:bg-surface-muted focus:outline-none transition-colors"
                  >
                    {saving ? <Loader2 className="animate-spin h-4 w-4 mr-2" /> : <Plus className="h-4 w-4 mr-2" />}
                    Додати фото
                  </button>
                </div>
              </div>
              
              {photoGroup.product_photos?.length === 0 ? (
                <div className="text-center py-12 bg-surface-muted/30 rounded border border-dashed border-border/40">
                  <ImageIcon className="mx-auto h-12 w-12 text-text-light" />
                  <h3 className="mt-2 text-sm font-medium text-text">Немає фотографій</h3>
                  <p className="mt-1 text-sm text-text-light">Завантажте фотографії для цього товару.</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                  {[...photoGroup.product_photos]
                    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
                    .map((photo) => (
                    <div key={photo.id} className={`relative rounded-lg overflow-hidden border-2 transition-all ${
                      photo.is_main ? 'border-primary ring-2 ring-primary/20' : 'border-border/30'
                    }`}>
                      <div className="aspect-[3/4]">
                        <img src={photo.url} alt="" className="w-full h-full object-cover" />
                      </div>
                      
                      {photo.is_main && (
                        <div className="absolute top-2 left-2 bg-primary text-on-primary text-xs px-2 py-1 rounded shadow-sm flex items-center font-medium">
                          <Star className="h-3 w-3 mr-1 fill-current" />
                          Головне
                        </div>
                      )}
                      
                      <div className="flex gap-1 p-2 bg-surface border-t border-border/20">
                        {!photo.is_main && (
                          <button
                            onClick={() => handleSetMainPhoto(photo.id)}
                            disabled={saving}
                            className="flex-1 text-xs py-1 bg-surface border border-border/40 rounded hover:bg-surface-muted transition-colors text-text"
                          >
                            Зробити головним
                          </button>
                        )}
                        <button
                          onClick={() => handleDeletePhoto(photo)}
                          disabled={saving}
                          className={`px-2 py-1 bg-danger/10 border border-danger/20 text-danger rounded hover:bg-danger/20 text-xs transition-colors ${photo.is_main ? 'w-full' : ''}`}
                          title="Видалити"
                        >
                          <Trash2 className="h-3 w-3 mx-auto" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* DISCOUNT MODAL */}
      {discountTarget && (
        <DiscountModal
          title={discountTarget.mode === 'bulk' ? 'Знижка для обраних товарів' : 'Знижка на товар'}
          subtitle={
            discountTarget.mode === 'bulk'
              ? `Обрано товарів: ${discountTarget.ids.length}`
              : discountTarget.product.name
          }
          initialPercent={discountTarget.mode === 'single' ? discountTarget.product.discount_percent : 0}
          initialEndsAt={discountTarget.mode === 'single' ? discountTarget.product.discount_ends_at : null}
          saving={saving}
          onClose={() => setDiscountTarget(null)}
          onApply={(values) => {
            const ids = discountTarget.mode === 'bulk'
              ? discountTarget.ids
              : [discountTarget.product.id];
            void applyDiscountToIds(ids, values);
          }}
        />
      )}

      {/* VARIANTS MODAL */}
      {variantsGroup && (
        <VariantsModal
          group={variantsGroup}
          colors={colors}
          sizes={sizes}
          onClose={() => setVariantsGroup(null)}
          onUpdate={(updatedGroup) => {
            setGroups(groups.map(g => g.id === updatedGroup.id ? updatedGroup : g));
            setVariantsGroup(updatedGroup);
          }}
          onRefresh={fetchData}
        />
      )}
    </div>
  );
}

function VariantsModal({ group, onClose, onUpdate, onRefresh, colors, sizes }) {
  const [variants, setVariants] = useState(group.product_skus || []);
  const [articles, setArticles] = useState({});
  const [loading, setLoading] = useState(true);
  const [moving, setMoving] = useState(null); // variant id який переміщуємо
  const [groupSearch, setGroupSearch] = useState('');
  const [groupResults, setGroupResults] = useState([]);

  const handleUpdateVariantAttribute = async (variantId, field, value) => {
    const dbValue = value === "" ? null : value;
    try {
      const { error } = await supabase
        .from('product_skus')
        .update({ [field]: dbValue })
        .eq('id', variantId);

      if (error) throw error;

      const updated = variants.map(v => 
        v.id === variantId ? { ...v, [field]: dbValue } : v
      );
      setVariants(updated);
      onUpdate({ ...group, product_skus: updated });
    } catch (error) {
      alert('Помилка оновлення: ' + error.message);
    }
  };

  // Завантажуємо деталі артикулів (ціна, назва з облікової)
  const variantArticleKey = variants.map(v => v.article_id).filter(Boolean).sort((a, b) => a - b).join(',');
  useEffect(() => {
    let active = true;
    async function loadArticles() {
      const ids = variantArticleKey ? variantArticleKey.split(',').map(Number) : [];
      if (ids.length === 0) {
        if (active) setLoading(false);
        return;
      }
      
      const { data, error } = await supabase
        .from('product_view')
        .select('article_id, text_name, price, quantity, shop_name')
        .eq('is_deleted', false)
        .in('article_id', ids);

      if (!active) return;
      if (error) {
        console.error('Error loading variant articles:', error);
        setLoading(false);
        return;
      }
      
      // Групуємо по article_id
      const map = {};
      data?.forEach(row => {
        if (!map[row.article_id]) {
          map[row.article_id] = { ...row, shops: [] };
        }
        map[row.article_id].shops.push({
          shop_name: row.shop_name,
          quantity: row.quantity
        });
      });
      
      setArticles(map);
      setLoading(false);
    }
    loadArticles();
    return () => { active = false; };
  }, [variantArticleKey]);

  // Пошук товарів для переміщення
  useEffect(() => {
    let active = true;
    if (!groupSearch.trim()) {
      const timer = setTimeout(() => { if (active) setGroupResults([]); }, 0);
      return () => { active = false; clearTimeout(timer); };
    }
    const timer = setTimeout(async () => {
      const safeSearch = groupSearch.replace(/[,%()\\.*]/g, '').trim();
      if (!safeSearch) { if (active) setGroupResults([]); return; }
      const { data, error } = await supabase
        .from('products')
        .select('id, name')
        .ilike('name', `%${safeSearch}%`)
        .neq('id', group.id)
        .limit(8);
      if (!active) return;
      if (error) {
        console.error('Error searching products:', error);
        setGroupResults([]);
        return;
      }
      setGroupResults(data || []);
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [groupSearch, group.id]);

  const handleDelete = async (variant) => {
    if (!window.confirm(`Видалити варіант?`)) return;
    
    const { error } = await supabase
      .from('product_skus')
      .delete()
      .eq('id', variant.id);
    
    if (!error) {
      let updated = variants.filter(v => v.id !== variant.id);
      
      if (variant.is_main && updated.length > 0) {
        const newMainId = updated[0].id;
        const { error: mainError } = await supabase
          .from('product_skus')
          .update({ is_main: true })
          .eq('id', newMainId);
        if (mainError) {
          alert(`Варіант видалено, але не вдалося призначити головний: ${mainError.message}`);
        } else {
          updated = updated.map(v => v.id === newMainId ? { ...v, is_main: true } : v);
        }
      }
      
      setVariants(updated);
      onUpdate({ ...group, product_skus: updated });
    } else {
      alert(`Помилка видалення варіанта: ${error.message}`);
    }
  };

  const handleSetMain = async (variant) => {
    try {
      // Виконуємо послідовно: спочатку знімаємо старий main
      const { error: resetError } = await supabase
        .from('product_skus')
        .update({ is_main: false })
        .eq('product_id', group.id);
      if (resetError) throw resetError;

      const { error: setMainError } = await supabase
        .from('product_skus')
        .update({ is_main: true })
        .eq('id', variant.id);
      if (setMainError) throw setMainError;
      
      const updated = variants.map(v => ({ ...v, is_main: v.id === variant.id }));
      setVariants(updated);
      onUpdate({ ...group, product_skus: updated });
    } catch (err) {
      console.error(err);
      alert('Помилка зміни головного артикулу');
    }
  };

  const handleMove = async (variant, targetGroupId) => {
    const { error } = await supabase
      .from('product_skus')
      .update({ product_id: targetGroupId, is_main: false })
      .eq('id', variant.id);
    
    if (!error) {
      let updated = variants.filter(v => v.id !== variant.id);
      
      if (variant.is_main && updated.length > 0) {
        const newMainId = updated[0].id;
        const { error: sourceMainError } = await supabase
          .from('product_skus')
          .update({ is_main: true })
          .eq('id', newMainId);
        if (sourceMainError) {
          alert(`Варіант переміщено, але не вдалося призначити головний у поточній картці товару: ${sourceMainError.message}`);
        } else {
          updated = updated.map(v => v.id === newMainId ? { ...v, is_main: true } : v);
        }
      }

      const { data: targetVariants, error: targetLoadError } = await supabase
        .from('product_skus')
        .select('id, is_main')
        .eq('product_id', targetGroupId);
      if (targetLoadError) {
        alert(`Варіант переміщено, але не вдалося перевірити цільовий товар: ${targetLoadError.message}`);
      } else if (targetVariants.length > 0 && !targetVariants.some(v => v.is_main)) {
        const { error: targetMainError } = await supabase
          .from('product_skus')
          .update({ is_main: true })
          .eq('id', targetVariants[0].id);
        if (targetMainError) {
          alert(`Варіант переміщено, але не вдалося призначити головний у цільовому товарі: ${targetMainError.message}`);
        }
      }
      
      setVariants(updated);
      onUpdate({ ...group, product_skus: updated });
      setMoving(null);
      setGroupSearch('');
      setGroupResults([]);
      await onRefresh();
    } else {
      alert(`Помилка переміщення варіанта: ${error.message}`);
    }
  };

  return (
    <div className="fixed inset-0 bg-overlay z-50 flex items-center justify-center p-2 sm:p-4 overflow-hidden">
      <div className="bg-surface rounded-md shadow-xl w-full max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden border border-border/30 text-text">
        <div className="flex justify-between items-center px-4 py-3 sm:px-5 border-b border-border/20 shrink-0">
          <div>
            <h3 className="text-lg font-serif font-medium text-text">Варіанти товару</h3>
            <p className="text-sm text-text-light">{group.name}</p>
          </div>
          <button onClick={onClose} className="text-text-light hover:text-text">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 min-h-0 p-4">
          {loading ? (
            <div className="text-center py-8 text-text-light">Завантаження...</div>
          ) : variants.length === 0 ? (
            <div className="text-center py-8 text-text-light">Варіантів немає</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-surface-muted/60 text-text-light text-xs uppercase border-b border-border/20">
                <tr>
                  <th className="px-3 py-2 text-left">Артикул / Назва</th>
                  <th className="px-3 py-2 text-left">Розмір</th>
                  <th className="px-3 py-2 text-left">Колір</th>
                  <th className="px-3 py-2 text-right">Ціна</th>
                  <th className="px-3 py-2 text-center">Наявність</th>
                  <th className="px-3 py-2 text-right">Дії</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/20">
                {variants.map(variant => {
                  const art = articles[variant.article_id];
                  const totalQty = art?.shops?.reduce((s, sh) => s + (sh.quantity || 0), 0) || 0;
                  
                  return (
                    <React.Fragment key={variant.id}>
                      <tr className="hover:bg-surface-muted/30 transition-colors">
                        <td className="px-3 py-3 max-w-xs md:max-w-md">
                          <div className="font-medium text-text flex items-center gap-2">
                            <span className="font-mono text-xs">{variant.article_id}</span>
                            {variant.is_main && (
                              <span className="text-xs bg-success/15 text-success px-1.5 py-0.5 rounded font-medium">
                                Головний
                              </span>
                            )}
                          </div>
                          <div 
                            className="text-xs text-text-light mt-1 break-words line-clamp-2 hover:line-clamp-none cursor-pointer transition-all" 
                            title={art?.text_name}
                          >
                            {art?.text_name || '—'}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <select
                            value={variant.size_id || ""}
                            onChange={(e) => handleUpdateVariantAttribute(variant.id, 'size_id', e.target.value)}
                            className="border border-border/30 hover:border-border/60 rounded px-1.5 py-1 text-sm bg-background text-text cursor-pointer focus:border-primary focus:outline-none transition-all w-full"
                          >
                            <option value="">—</option>
                            {sizes.map(s => (
                              <option key={s.id} value={s.id}>{s.name}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-3">
                          <select
                            value={variant.color_id || ""}
                            onChange={(e) => handleUpdateVariantAttribute(variant.id, 'color_id', e.target.value)}
                            className="border border-border/30 hover:border-border/60 rounded px-1.5 py-1 text-sm bg-background text-text cursor-pointer focus:border-primary focus:outline-none transition-all w-full"
                          >
                            <option value="">—</option>
                            {colors.map(c => (
                              <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-3 text-right whitespace-nowrap font-medium text-text">{formatPrice(art?.price)}</td>
                        <td className="px-3 py-3 text-center">
                          <span className={`text-xs font-medium px-2 py-1 rounded-full whitespace-nowrap ${
                            totalQty > 0 
                              ? 'bg-success/15 text-success' 
                              : 'bg-danger/15 text-danger'
                          }`}>
                            {totalQty > 0 ? `${totalQty} шт` : 'Немає'}
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex justify-end gap-1">
                            {!variant.is_main && (
                              <button
                                onClick={() => handleSetMain(variant)}
                                className="text-xs px-2 py-1 border border-border/40 rounded hover:bg-surface-muted text-text transition-colors"
                                title="Зробити головним"
                              >
                                ★
                              </button>
                            )}
                            <button
                              onClick={() => setMoving(moving === variant.id ? null : variant.id)}
                              className="text-xs px-2 py-1 border border-border/40 rounded hover:bg-surface-muted text-primary transition-colors font-medium"
                              title="Перемістити в інший товар"
                            >
                              →
                            </button>
                            <button
                              onClick={() => handleDelete(variant)}
                              className="text-xs px-2 py-1 border border-danger/20 rounded hover:bg-danger/10 text-danger transition-colors"
                              title="Видалити варіант"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      
                      {/* Рядок переміщення */}
                      {moving === variant.id && (
                        <tr className="bg-surface-muted/40">
                          <td colSpan="6" className="px-3 py-3">
                            <div className="flex items-center gap-2">
                              <span className="text-xs text-text font-medium whitespace-nowrap">
                                Перемістити до товару:
                              </span>
                              <div className="relative flex-1">
                                <input
                                  type="text"
                                  value={groupSearch}
                                  onChange={e => setGroupSearch(e.target.value)}
                                  placeholder="Пошук товару..."
                                  className="w-full border border-border/40 rounded px-2 py-1 text-xs focus:outline-none focus:border-primary bg-background text-text"
                                  autoFocus
                                />
                                {groupResults.length > 0 && (
                                  <div className="absolute z-10 w-full mt-1 bg-surface border border-border/30 rounded shadow-lg max-h-40 overflow-y-auto">
                                    {groupResults.map(g => (
                                      <div
                                        key={g.id}
                                        onClick={() => handleMove(variant, g.id)}
                                        className="px-3 py-2 text-xs cursor-pointer hover:bg-surface-muted/40 text-text"
                                      >
                                        {g.name}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                              <button
                                onClick={() => { setMoving(null); setGroupSearch(''); }}
                                className="text-xs text-text-light hover:text-text transition-colors"
                              >
                                Скасувати
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
