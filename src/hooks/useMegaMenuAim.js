import { useState, useRef, useEffect, useCallback } from 'react';
import { isMovingTowardPanel } from '../utils/safeTriangle';

const TRANSIT_IDLE_CLOSE_MS = 240;
const OUTSIDE_TRIANGLE_CLOSE_MS = 75;
const PANEL_LEAVE_CLOSE_MS = 120;
const TAB_SETTLE_DELAY_MS = 220;
const HISTORY_MAX_POINTS = 5;
const HISTORY_LOOKBACK_MS = 140;

/**
 * Хук «безпечного трикутника» (Safe Triangle / Menu Aim) для мегаменю:
 * 1. Утримує мегаменю відкритим під час діагонального руху курсора від кнопки «Каталог» до панелі.
 * 2. Захищає вкладки статі від випадкового перемикання під час діагонального руху до колонок категорій,
 *    але миттєво перемикає вкладки при горизонтальному русі й активує вкладку після короткої зупинки курсора.
 */
export function useMegaMenuAim({ currentGender, onSelectGender }) {
  const [megaOpen, setMegaOpen] = useState(false);

  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const columnsRef = useRef(null);

  const inTriggerRef = useRef(false);
  const inPanelRef = useRef(false);
  const lastTriggerPointRef = useRef(null);
  const transitOriginRef = useRef(null);

  const closeTimerRef = useRef(null);
  const tabTimerRef = useRef(null);
  const mouseHistoryRef = useRef([]);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const clearTabTimer = useCallback(() => {
    if (tabTimerRef.current) {
      clearTimeout(tabTimerRef.current);
      tabTimerRef.current = null;
    }
  }, []);

  const closeMega = useCallback(() => {
    clearCloseTimer();
    clearTabTimer();
    transitOriginRef.current = null;
    inTriggerRef.current = false;
    inPanelRef.current = false;
    mouseHistoryRef.current = [];
    setMegaOpen(false);
  }, [clearCloseTimer, clearTabTimer]);

  const scheduleClose = useCallback(
    (delayMs) => {
      clearCloseTimer();
      closeTimerRef.current = setTimeout(() => {
        if (!inTriggerRef.current && !inPanelRef.current) {
          closeMega();
        }
      }, delayMs);
    },
    [clearCloseTimer, closeMega]
  );

  // Відстеження діагонального руху від кнопки «Каталог» до панелі мегаменю
  useEffect(() => {
    if (!megaOpen) return undefined;

    const handleWindowMouseMove = (ev) => {
      if (inTriggerRef.current || inPanelRef.current) return;

      const origin = transitOriginRef.current;
      const panelEl = panelRef.current;
      if (!origin || !panelEl) return;

      const panelRect = panelEl.getBoundingClientRect();
      const current = { x: ev.clientX, y: ev.clientY };

      const headingToPanel = isMovingTowardPanel({
        origin,
        current,
        panelRect,
        padX: 0,
        padY: 6,
      });

      if (headingToPanel) {
        // Поки курсор рухається всередині трикутника до панелі — подовжуємо таймер
        scheduleClose(TRANSIT_IDLE_CLOSE_MS);
      } else {
        // Курсор пішов убік (наприклад, на «Про нас») або вгору — швидко закриваємо
        scheduleClose(OUTSIDE_TRIANGLE_CLOSE_MS);
      }
    };

    const handleKeyDown = (ev) => {
      if (ev.key === 'Escape') {
        closeMega();
      }
    };

    window.addEventListener('mousemove', handleWindowMouseMove, { passive: true });
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [megaOpen, scheduleClose, closeMega]);

  useEffect(() => {
    return () => {
      clearCloseTimer();
      clearTabTimer();
    };
  }, [clearCloseTimer, clearTabTimer]);

  const recordPanelPoint = (clientX, clientY) => {
    const now = performance.now();
    const history = mouseHistoryRef.current;
    const last = history[history.length - 1];
    if (last && Math.hypot(clientX - last.x, clientY - last.y) < 3 && now - last.t < 16) {
      return;
    }
    history.push({ x: clientX, y: clientY, t: now });
    if (history.length > HISTORY_MAX_POINTS) {
      history.shift();
    }
  };

  const getRecentOrigin = () => {
    const history = mouseHistoryRef.current;
    if (history.length === 0) return null;
    const cutoff = performance.now() - HISTORY_LOOKBACK_MS;
    for (let i = 0; i < history.length; i += 1) {
      if (history[i].t >= cutoff) {
        return history[i];
      }
    }
    return history[0];
  };

  // Обробники для тригера «Каталог»
  const triggerProps = {
    ref: triggerRef,
    onMouseEnter: (e) => {
      inTriggerRef.current = true;
      transitOriginRef.current = null;
      lastTriggerPointRef.current = { x: e.clientX, y: e.clientY };
      clearCloseTimer();
      setMegaOpen(true);
    },
    onMouseMove: (e) => {
      lastTriggerPointRef.current = { x: e.clientX, y: e.clientY };
    },
    onMouseLeave: (e) => {
      inTriggerRef.current = false;
      const related = e.relatedTarget;
      if (panelRef.current && related instanceof Node && panelRef.current.contains(related)) {
        return;
      }
      transitOriginRef.current = lastTriggerPointRef.current || { x: e.clientX, y: e.clientY };
      scheduleClose(TRANSIT_IDLE_CLOSE_MS);
    },
  };

  // Обробники для самої панелі мегаменю
  const panelProps = {
    ref: panelRef,
    onMouseEnter: (e) => {
      inPanelRef.current = true;
      transitOriginRef.current = null;
      clearCloseTimer();
      recordPanelPoint(e.clientX, e.clientY);
    },
    onMouseMove: (e) => {
      recordPanelPoint(e.clientX, e.clientY);
    },
    onMouseLeave: (e) => {
      inPanelRef.current = false;
      clearTabTimer();
      const related = e.relatedTarget;
      if (triggerRef.current && related instanceof Node && triggerRef.current.contains(related)) {
        return;
      }
      scheduleClose(PANEL_LEAVE_CLOSE_MS);
    },
  };

  // Обробники для області колонок категорій під вкладками
  const columnsProps = {
    ref: columnsRef,
    onMouseEnter: () => {
      // Курсор дійшов до колонок — скасовуємо відкладене перемикання вкладки
      clearTabTimer();
    },
  };

  const evaluateTabIntent = (slug, clientX, clientY) => {
    if (slug === currentGender) {
      clearTabTimer();
      return;
    }

    const origin = getRecentOrigin();
    const columnsEl = columnsRef.current;
    const columnsRect = columnsEl ? columnsEl.getBoundingClientRect() : null;

    const movingToColumns = isMovingTowardPanel({
      origin,
      current: { x: clientX, y: clientY },
      panelRect: columnsRect,
      padX: 24,
      padY: 4,
    });

    clearTabTimer();

    if (!movingToColumns) {
      // Горизонтальний перехід між вкладками — перемикаємо миттєво
      onSelectGender(slug);
    } else {
      // Діагональний рух до колонок — перемикнемо лише якщо курсор зупиниться на вкладці
      tabTimerRef.current = setTimeout(() => {
        onSelectGender(slug);
      }, TAB_SETTLE_DELAY_MS);
    }
  };

  const getTabAimProps = (slug) => ({
    onMouseEnter: (e) => evaluateTabIntent(slug, e.clientX, e.clientY),
    onMouseMove: (e) => evaluateTabIntent(slug, e.clientX, e.clientY),
    onMouseLeave: () => clearTabTimer(),
    onFocus: () => {
      clearTabTimer();
      onSelectGender(slug);
    },
  });

  const toggleMega = useCallback(() => {
    if (megaOpen) {
      closeMega();
    } else {
      clearCloseTimer();
      setMegaOpen(true);
    }
  }, [megaOpen, closeMega, clearCloseTimer]);

  return {
    megaOpen,
    closeMega,
    toggleMega,
    triggerProps,
    panelProps,
    columnsProps,
    getTabAimProps,
  };
}
