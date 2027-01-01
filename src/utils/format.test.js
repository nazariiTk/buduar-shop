import { describe, it, expect } from 'vitest';
import {
  getName,
  formatPrice,
  getActiveDiscountPercent,
  isDiscountExpired,
  getDiscountedPrice,
  endOfLocalDayIso,
} from './format';

describe('getName', () => {
  it('returns name when present', () => {
    expect(getName({ name: 'Шовковий халат' })).toBe('Шовковий халат');
  });

  it('falls back to name_uk when name is missing', () => {
    expect(getName({ name_uk: 'Мереживний бюстгальтер' })).toBe('Мереживний бюстгальтер');
  });

  it('prefers name over name_uk when both are provided', () => {
    expect(getName({ name: 'Корсет Будуар', name_uk: 'Стара назва' })).toBe('Корсет Будуар');
  });

  it('returns empty string for null and undefined', () => {
    expect(getName(null)).toBe('');
    expect(getName(undefined)).toBe('');
  });

  it('returns empty string for empty objects or empty names', () => {
    expect(getName({})).toBe('');
    expect(getName({ name: '' })).toBe('');
    expect(getName({ name: '', name_uk: '' })).toBe('');
  });
});

describe('formatPrice', () => {
  it('formats positive numbers with non-breaking space before currency symbol', () => {
    expect(formatPrice(1250)).toMatch(/^1[\s\u00A0]250\u00A0₴$/);
    expect(formatPrice(1250).replace(/\u00A0/g, ' ')).toBe('1 250 ₴');
    expect(formatPrice(99)).toBe('99\u00A0₴');
  });

  it('formats numeric strings correctly', () => {
    expect(formatPrice('500')).toBe('500\u00A0₴');
    expect(formatPrice('2500').replace(/\u00A0/g, ' ')).toBe('2 500 ₴');
  });

  it('returns "0\\u00A0₴" for zero', () => {
    expect(formatPrice(0)).toBe('0\u00A0₴');
    expect(formatPrice('0')).toBe('0\u00A0₴');
  });

  it('returns "0\\u00A0₴" for negative values', () => {
    expect(formatPrice(-100)).toBe('0\u00A0₴');
    expect(formatPrice('-50')).toBe('0\u00A0₴');
  });

  it('returns "0\\u00A0₴" for non-finite and invalid inputs', () => {
    expect(formatPrice(null)).toBe('0\u00A0₴');
    expect(formatPrice(undefined)).toBe('0\u00A0₴');
    expect(formatPrice(NaN)).toBe('0\u00A0₴');
    expect(formatPrice(Infinity)).toBe('0\u00A0₴');
    expect(formatPrice('invalid')).toBe('0\u00A0₴');
    expect(formatPrice('')).toBe('0\u00A0₴');
  });
});

describe('discount helpers', () => {
  const now = new Date('2026-12-10T12:00:00.000Z');

  it('returns 0 when discount is missing, zero, or expired', () => {
    expect(getActiveDiscountPercent(null, now)).toBe(0);
    expect(getActiveDiscountPercent({ discount_percent: 0 }, now)).toBe(0);
    expect(
      getActiveDiscountPercent(
        { discount_percent: 25, discount_ends_at: '2026-12-09T23:59:59.000Z' },
        now
      )
    ).toBe(0);
    expect(
      isDiscountExpired(
        { discount_percent: 25, discount_ends_at: '2026-12-09T23:59:59.000Z' },
        now
      )
    ).toBe(true);
  });

  it('returns active percent when no expiry or expiry is in the future', () => {
    expect(
      getActiveDiscountPercent({ discount_percent: 20, discount_ends_at: null }, now)
    ).toBe(20);
    expect(
      getActiveDiscountPercent(
        { discount_percent: 15, discount_ends_at: '2026-12-21T21:59:59.000Z' },
        now
      )
    ).toBe(15);
    expect(getActiveDiscountPercent({ discount_percent: 95 }, now)).toBe(90);
  });

  it('computes rounded discounted price correctly', () => {
    expect(getDiscountedPrice(1000, 20)).toBe(800);
    expect(getDiscountedPrice(1255, 15)).toBe(1067);
    expect(getDiscountedPrice(1000, 0)).toBe(1000);
    expect(getDiscountedPrice(0, 20)).toBe(0);
  });

  it('converts YYYY-MM-DD to end of local day ISO string', () => {
    const iso = endOfLocalDayIso('2026-12-21');
    const parsed = new Date(iso);
    expect(parsed.getFullYear()).toBe(2026);
    expect(parsed.getMonth()).toBe(11);
    expect(parsed.getDate()).toBe(21);
    expect(parsed.getHours()).toBe(23);
    expect(parsed.getMinutes()).toBe(59);
    expect(endOfLocalDayIso('')).toBeNull();
  });
});
