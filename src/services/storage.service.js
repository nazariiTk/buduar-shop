import { supabase } from '../lib/supabase';

const BUCKET_NAME = 'products';
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const MIME_EXTENSION_MAP = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
};

export const ALLOWED_IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/avif';

/**
 * Перевіряє тип і розмір зображення (блокує SVG та занадто великі файли).
 * @param {File} file
 */
export function validateProductImageFile(file) {
  if (!file || !(file instanceof File)) {
    throw new Error('Оберіть файл зображення.');
  }
  const ext = MIME_EXTENSION_MAP[file.type];
  if (!ext) {
    throw new Error('Дозволені формати зображень: JPEG, PNG, WebP, AVIF.');
  }
  if (file.size <= 0 || file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error('Розмір зображення має бути до 10 МБ.');
  }
  return ext;
}

/**
 * Формує безпечний шлях у бакеті з UUID та розширенням за MIME-типом.
 * @param {string|number} folder
 * @param {File} file
 * @returns {string}
 */
export function buildSafeImagePath(folder, file) {
  const ext = validateProductImageFile(file);
  const safeFolder = String(folder).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeFolder) {
    throw new Error('Некоректна папка для завантаження фото.');
  }
  return `${safeFolder}/${crypto.randomUUID()}.${ext}`;
}

/**
 * Завантажує файл у бакет та повертає публічний URL.
 * @param {File} file - Файл для завантаження
 * @param {string} path - Шлях у бакеті (наприклад, '{product_id}/{uuid}.jpg')
 * @returns {Promise<string>} - Публічний URL завантаженого файлу
 */
export async function uploadProductImage(file, path) {
  validateProductImageFile(file);

  if (typeof path !== 'string' || !path || path.startsWith('/') || path.includes('..')) {
    throw new Error('Некоректний шлях завантаження фото.');
  }

  const { error } = await supabase
    .storage
    .from(BUCKET_NAME)
    .upload(path, file, {
      cacheControl: '3600',
      contentType: file.type,
      upsert: false,
    });

  if (error) {
    throw new Error(`Помилка завантаження фото ${path}: ${error.message}`);
  }

  const { data: publicUrlData } = supabase
    .storage
    .from(BUCKET_NAME)
    .getPublicUrl(path);

  return publicUrlData.publicUrl;
}

/**
 * Видаляє файл з бакету за його шляхом.
 * @param {string} path - Шлях файлу у бакеті
 */
export async function deleteProductImage(path) {
  const { error } = await supabase
    .storage
    .from(BUCKET_NAME)
    .remove([path]);

  if (error) {
    console.error(`Помилка видалення фото ${path}:`, error.message);
    throw error;
  }
}
