import { describe, it, expect } from 'vitest';
import { isPointInTriangle, isMovingTowardPanel } from './safeTriangle';

describe('isPointInTriangle', () => {
  const a = { x: 100, y: 50 };
  const b = { x: 0, y: 200 };
  const c = { x: 300, y: 200 };

  it('returns true for a point strictly inside the triangle (both windings)', () => {
    expect(isPointInTriangle({ x: 120, y: 140 }, a, b, c)).toBe(true);
    expect(isPointInTriangle({ x: 120, y: 140 }, a, c, b)).toBe(true);
  });

  it('returns true for a point on the triangle edge', () => {
    expect(isPointInTriangle({ x: 150, y: 200 }, a, b, c)).toBe(true);
  });

  it('returns false for points outside the triangle', () => {
    expect(isPointInTriangle({ x: 200, y: 60 }, a, b, c)).toBe(false);
    expect(isPointInTriangle({ x: 100, y: 220 }, a, b, c)).toBe(false);
    expect(isPointInTriangle({ x: 10, y: 70 }, a, b, c)).toBe(false);
  });

  it('returns false for degenerate collinear vertices or null inputs', () => {
    expect(
      isPointInTriangle({ x: 50, y: 50 }, { x: 0, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 100 })
    ).toBe(false);
    expect(isPointInTriangle(null, a, b, c)).toBe(false);
  });
});

describe('isMovingTowardPanel (Mega-menu Safe Triangle)', () => {
  const columnsRect = { left: 100, top: 160, right: 1300, bottom: 420 };

  it('returns false on horizontal move between adjacent gender tabs (instant switch)', () => {
    const origin = { x: 180, y: 115 }; // Вкладка "Жінкам"
    const current = { x: 280, y: 116 }; // Горизонтальний перехід на "Чоловікам"
    expect(isMovingTowardPanel({ origin, current, panelRect: columnsRect })).toBe(false);
  });

  it('returns true on diagonal downward-right move from left tab toward right columns', () => {
    const origin = { x: 180, y: 115 }; // Вкладка "Жінкам"
    const current = { x: 280, y: 130 }; // Діагональ через "Чоловікам" до правої колонки
    expect(isMovingTowardPanel({ origin, current, panelRect: columnsRect })).toBe(true);
  });

  it('returns true on diagonal downward-left move from right tab toward left columns', () => {
    const origin = { x: 420, y: 115 }; // Вкладка "Дітям"
    const current = { x: 300, y: 135 }; // Діагональ вліво-вниз через "Чоловікам"
    expect(isMovingTowardPanel({ origin, current, panelRect: columnsRect })).toBe(true);
  });

  it('returns false when moving upward away from the panel', () => {
    const origin = { x: 280, y: 125 };
    const current = { x: 280, y: 95 };
    expect(isMovingTowardPanel({ origin, current, panelRect: columnsRect })).toBe(false);
  });

  it('keeps full-width mega-menu open on diagonal move from "Каталог" trigger, but not on horizontal move to "Про нас"', () => {
    const fullPanelRect = { left: 0, top: 80, right: 1440, bottom: 380 };
    const exitCatalog = { x: 880, y: 52 };

    // Діагональний рух вліво-вниз через шапку до лівих колонок меню
    expect(
      isMovingTowardPanel({
        origin: exitCatalog,
        current: { x: 620, y: 68 },
        panelRect: fullPanelRect,
        padX: 0,
        padY: 4,
      })
    ).toBe(true);

    // Горизонтальний рух праворуч на сусідній пункт "Про нас"
    expect(
      isMovingTowardPanel({
        origin: exitCatalog,
        current: { x: 960, y: 52 },
        panelRect: fullPanelRect,
        padX: 0,
        padY: 4,
      })
    ).toBe(false);
  });
});
