function crossProduct(p1, p2, p3) {
  return (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
}

/**
 * Перевіряє, чи точка `point` лежить всередині (або на межі) трикутника `a-b-c`.
 * Не залежить від напрямку обходу вершин. Вироджений трикутник повертає `false`.
 *
 * @param {{ x: number, y: number }} point
 * @param {{ x: number, y: number }} a
 * @param {{ x: number, y: number }} b
 * @param {{ x: number, y: number }} c
 * @returns {boolean}
 */
export function isPointInTriangle(point, a, b, c) {
  if (!point || !a || !b || !c) return false;

  const area2 = crossProduct(a, b, c);
  if (Math.abs(area2) < 1e-6) return false;

  const d1 = crossProduct(point, a, b);
  const d2 = crossProduct(point, b, c);
  const d3 = crossProduct(point, c, a);

  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;

  return !(hasNeg && hasPos);
}

/**
 * Перевіряє, чи курсор рухається від точки `origin` по діагоналі вниз
 * у «безпечному трикутнику», основа якого лежить на верхній грані `panelRect`.
 *
 * Горизонтальний рух уздовж рядка вкладок / шапки (без зміщення вниз) повертає `false`,
 * щоб сусідні елементи перемикалися миттєво.
 *
 * @param {object} params
 * @param {{ x: number, y: number } | null} params.origin - Попередня позиція курсора
 * @param {{ x: number, y: number } | null} params.current - Поточна позиція курсора
 * @param {{ left: number, top: number, right: number, bottom: number } | null} params.panelRect
 * @param {number} [params.padX=24] - Горизонтальний запас основи трикутника (px)
 * @param {number} [params.padY=0] - Зміщення основи трикутника вниз углиб панелі (px)
 * @param {number} [params.minDownwardPx=1] - Мінімальне зміщення курсора вниз (px)
 * @returns {boolean}
 */
export function isMovingTowardPanel({
  origin,
  current,
  panelRect,
  padX = 24,
  padY = 0,
  minDownwardPx = 1,
}) {
  if (!origin || !current || !panelRect) return false;
  if (panelRect.right <= panelRect.left) return false;

  // Курсор має дійсно зміщуватись вниз у напрямку панелі
  if (current.y - origin.y < minDownwardPx) {
    return false;
  }

  const baseY = panelRect.top + padY;
  // Якщо початок руху вже нижче основи панелі, трикутник не потрібен
  if (origin.y >= baseY) {
    return false;
  }

  const leftCorner = { x: panelRect.left - padX, y: baseY };
  const rightCorner = { x: panelRect.right + padX, y: baseY };

  return isPointInTriangle(current, origin, leftCorner, rightCorner);
}
