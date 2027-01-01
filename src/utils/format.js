const priceFormatter = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 });
const shortDateFormatter = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit' });
const longDateFormatter = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long' });

export function getName(item) {
  return item?.name || item?.name_uk || '';
}

export function formatPrice(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return '0\u00A0₴';
  }
  return `${priceFormatter.format(num)}\u00A0₴`;
}

export function getActiveDiscountPercent(product, now = new Date()) {
  const raw = Number(product?.discount_percent);
  if (!Number.isFinite(raw) || raw <= 0) {
    return 0;
  }
  if (product?.discount_ends_at) {
    const endsAt = new Date(product.discount_ends_at);
    if (!Number.isNaN(endsAt.getTime()) && endsAt.getTime() <= now.getTime()) {
      return 0;
    }
  }
  return Math.min(90, Math.round(raw));
}

export function isDiscountExpired(product, now = new Date()) {
  const raw = Number(product?.discount_percent);
  if (!Number.isFinite(raw) || raw <= 0 || !product?.discount_ends_at) {
    return false;
  }
  const endsAt = new Date(product.discount_ends_at);
  return !Number.isNaN(endsAt.getTime()) && endsAt.getTime() <= now.getTime();
}

export function getDiscountedPrice(price, discountPercent) {
  const base = Number(price);
  const pct = Number(discountPercent);
  if (!Number.isFinite(base) || base <= 0) {
    return 0;
  }
  if (!Number.isFinite(pct) || pct <= 0) {
    return base;
  }
  const clamped = Math.min(90, Math.round(pct));
  return Math.round((base * (100 - clamped)) / 100);
}

export function formatDiscountEndDate(isoString, variant = 'long') {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return variant === 'short'
    ? shortDateFormatter.format(date)
    : longDateFormatter.format(date);
}

export function toDateInputValue(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function endOfLocalDayIso(dateStr) {
  if (!dateStr) return null;
  const parts = String(dateStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) {
    return null;
  }
  const [year, month, day] = parts;
  const localEnd = new Date(year, month - 1, day, 23, 59, 59, 999);
  if (Number.isNaN(localEnd.getTime())) {
    return null;
  }
  return localEnd.toISOString();
}

export function addDaysEndOfDayValue(days, baseDate = new Date()) {
  const target = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + days);
  const year = target.getFullYear();
  const month = String(target.getMonth() + 1).padStart(2, '0');
  const day = String(target.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
