import { useState } from 'react';
import { X, Percent, Calendar, Loader2 } from 'lucide-react';
import {
  addDaysEndOfDayValue,
  endOfLocalDayIso,
  formatDiscountEndDate,
  toDateInputValue,
} from '../../utils/format';

const QUICK_PERCENTS = [10, 15, 20, 30, 50];

const QUICK_DURATIONS = [
  { label: 'Безстроково', days: null },
  { label: '1 день', days: 1 },
  { label: '3 дні', days: 3 },
  { label: '1 тиждень', days: 7 },
  { label: '2 тижні', days: 14 },
  { label: '1 місяць', days: 30 },
];

export default function DiscountModal({
  title,
  subtitle,
  initialPercent = 0,
  initialEndsAt = null,
  saving = false,
  onClose,
  onApply,
}) {
  const [percent, setPercent] = useState(String(initialPercent || 0));
  const [dateValue, setDateValue] = useState(() => toDateInputValue(initialEndsAt));

  const numericPercent = Math.min(90, Math.max(0, Math.round(Number(percent) || 0)));
  const todayStr = addDaysEndOfDayValue(0);

  const handleApply = () => {
    const endsAtIso = numericPercent > 0 && dateValue ? endOfLocalDayIso(dateValue) : null;
    onApply({
      discount_percent: numericPercent,
      discount_ends_at: endsAtIso,
    });
  };

  const previewIso = numericPercent > 0 && dateValue ? endOfLocalDayIso(dateValue) : null;

  return (
    <div className="fixed inset-0 bg-overlay z-50 flex items-center justify-center p-2 sm:p-4 overflow-hidden">
      <div className="bg-surface rounded-md shadow-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden border border-border/40 text-text">
        {/* Header */}
        <div className="flex justify-between items-start gap-3 px-4 py-3 sm:px-6 sm:py-4 border-b border-border/20 shrink-0">
          <div className="min-w-0">
            <h3 className="text-lg sm:text-xl font-serif text-text flex items-center gap-2">
              <Percent className="h-5 w-5 text-primary shrink-0" />
              <span className="truncate">{title}</span>
            </h3>
            {subtitle && (
              <p className="text-xs sm:text-sm text-text-light mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Закрити"
            className="text-text-light hover:text-text p-1 rounded hover:bg-surface-muted transition-colors shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 min-h-0 space-y-6">
          {/* Percent */}
          <div>
            <label className="block text-sm font-medium text-text mb-2">
              Розмір знижки (%)
            </label>
            <div className="flex items-center gap-3 mb-3">
              <div className="relative w-32">
                <input
                  type="number"
                  min="0"
                  max="90"
                  step="1"
                  value={percent}
                  onChange={(e) => setPercent(e.target.value)}
                  className="w-full border border-border/50 rounded-md pl-3 pr-8 py-2 text-base font-medium focus:outline-none focus:border-primary bg-background text-text"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-text-light text-sm font-medium">
                  %
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPercent('0');
                  setDateValue('');
                }}
                className={`px-3 py-2 text-xs font-medium rounded-md border transition-colors ${
                  numericPercent === 0
                    ? 'border-danger bg-danger/10 text-danger'
                    : 'border-border/40 text-text-light hover:bg-surface-muted'
                }`}
              >
                Прибрати (0%)
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {QUICK_PERCENTS.map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setPercent(String(val))}
                  className={`px-3.5 py-1.5 text-sm font-medium rounded-md border transition-colors ${
                    numericPercent === val
                      ? 'bg-primary border-primary text-on-primary'
                      : 'bg-background border-border/40 text-text hover:border-primary'
                  }`}
                >
                  -{val}%
                </button>
              ))}
            </div>
          </div>

          {/* Expiration */}
          {numericPercent > 0 && (
            <div className="pt-4 border-t border-border/20">
              <label className="block text-sm font-medium text-text mb-2 flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-primary" />
                Термін дії знижки
              </label>

              <div className="flex flex-wrap gap-2 mb-4">
                {QUICK_DURATIONS.map((opt) => {
                  const optDate = opt.days === null ? '' : addDaysEndOfDayValue(opt.days);
                  const isActive = dateValue === optDate;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setDateValue(optDate)}
                      className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md border transition-colors ${
                        isActive
                          ? 'bg-primary border-primary text-on-primary'
                          : 'bg-background border-border/40 text-text hover:border-primary'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs text-text-light mb-1">
                  Або оберіть конкретну дату (включно до 23:59):
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    min={todayStr}
                    value={dateValue}
                    onChange={(e) => setDateValue(e.target.value)}
                    className="flex-1 border border-border/50 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-primary bg-background text-text"
                  />
                  {dateValue && (
                    <button
                      type="button"
                      onClick={() => setDateValue('')}
                      className="px-3 py-2 text-xs border border-border/40 rounded-md text-text-light hover:bg-surface-muted transition-colors"
                    >
                      Безстроково
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Live preview */}
          <div className="p-3 rounded-md bg-surface-muted/50 border border-border/30 text-sm text-text">
            {numericPercent === 0 ? (
              <span className="text-text-light">Знижку буде прибрано з вибраних товарів.</span>
            ) : previewIso ? (
              <span>
                Знижка <strong className="text-primary">-{numericPercent}%</strong> діятиме до{' '}
                <strong>{formatDiscountEndDate(previewIso)}</strong> (23:59 включно).
              </span>
            ) : (
              <span>
                Знижка <strong className="text-primary">-{numericPercent}%</strong> діятиме{' '}
                <strong>безстроково</strong>.
              </span>
            )}
          </div>
        </div>

        {/* Sticky footer */}
        <div className="px-4 py-3 sm:px-6 border-t border-border/20 bg-surface-muted/30 flex justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 border border-border/40 rounded-md text-sm font-medium text-text bg-surface hover:bg-surface-muted disabled:opacity-50 transition-colors"
          >
            Скасувати
          </button>
          <button
            type="button"
            onClick={handleApply}
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 px-5 py-2 bg-primary text-on-primary rounded-md text-sm font-medium hover:bg-primary-hover disabled:opacity-50 transition-colors min-w-[140px]"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Застосувати
          </button>
        </div>
      </div>
    </div>
  );
}
