'use client';

import {
  formatDayRange,
  isPeriodQueryReady,
  periodDayRange,
  periodFromDayRange,
  periodsEqual,
  shiftPeriod,
  type Period,
} from '@fabxpert/shared';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { DateRangeCalendar } from '@/components/DateRangeCalendar';
import { watchDropdownPlacement } from '@/components/dropdownPlacement';
import { usePopoverDismiss } from '@/hooks/usePopoverDismiss';
import { FILTER_CONTROL_HEIGHT_CLASS, FILTER_FOCUS_CLASS } from './filterControlStyles';

/** Calendar width plus its padding and border. */
const POPOVER_WIDTH_PX = 298;
const SCREEN_MARGIN_PX = 8;

const stepClassName = `flex w-7 shrink-0 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-surface-hover hover:text-text-primary @min-[17rem]:w-8 ${FILTER_FOCUS_CLASS}`;

/**
 * The days a period covers, with arrows to the period before and after and a
 * calendar for any other range. Days that match a preset give that preset back,
 * so this and `PeriodSegmentedControl` can share one `Period`.
 */
export function DateRangeFilter({
  value,
  onChange,
  className = '',
}: {
  value: Period;
  onChange: (period: Period) => void;
  className?: string;
}) {
  const [now, setNow] = useState(() => new Date());
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // "Azi" left open overnight has to show the new day.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }

    function place() {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect) {
        const rightmost =
          document.documentElement.clientWidth - POPOVER_WIDTH_PX - SCREEN_MARGIN_PX;
        setPosition({
          left: Math.max(SCREEN_MARGIN_PX, Math.min(rect.left, rightmost)) + window.scrollX,
          top: rect.bottom + 6 + window.scrollY,
        });
      }
    }

    place();
    return watchDropdownPlacement(place);
  }, [open]);

  usePopoverDismiss(open, () => setOpen(false), triggerRef, popoverRef);

  const ready = isPeriodQueryReady(value);
  const range = periodDayRange(value, now);
  // The day stays with its month when the label wraps.
  const label = ready
    ? formatDayRange(range, now).replace(/(\d) (?=\p{L})/gu, '$1\u00a0')
    : 'Alege intervalul';

  function pickRange(from: string, to: string) {
    setOpen(false);
    triggerRef.current?.focus();
    const next = periodFromDayRange({ from, to });
    if (!periodsEqual(value, next)) {
      onChange(next);
    }
  }

  return (
    <div
      role="group"
      aria-label="Interval de date"
      className={`flex min-w-0 rounded-md bg-surface-raised ${FILTER_CONTROL_HEIGHT_CLASS} ${className}`}
    >
      <button
        type="button"
        disabled={!ready}
        onClick={() => onChange(shiftPeriod(value, -1))}
        aria-label="Perioada anterioară"
        title="Perioada anterioară"
        className={stepClassName}
      >
        <i className="ti ti-chevron-left text-base" aria-hidden="true" />
      </button>

      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Interval: ${label}. Alege alt interval`}
        onClick={() => setOpen((current) => !current)}
        className={`flex min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-1 @min-[17rem]:gap-1.5 text-xs font-medium text-text-primary transition-colors hover:bg-surface-hover ${FILTER_FOCUS_CLASS}`}
      >
        <i className="ti ti-calendar-event shrink-0 text-sm text-text-muted" aria-hidden="true" />
        {/* Wraps instead of cutting off: a range over two years is long on a phone. */}
        <span aria-live="polite" className="text-center leading-tight tabular-nums">
          {label}
        </span>
        <i className="ti ti-chevron-down shrink-0 text-xs text-text-muted" aria-hidden="true" />
      </button>

      <button
        type="button"
        disabled={!ready}
        onClick={() => onChange(shiftPeriod(value, 1))}
        aria-label="Perioada următoare"
        title="Perioada următoare"
        className={stepClassName}
      >
        <i className="ti ti-chevron-right text-base" aria-hidden="true" />
      </button>

      {open &&
        position &&
        createPortal(
          <>
            {/* Phones get a centred dialog over a dimmed page. */}
            <div className="fixed inset-0 z-40 bg-scrim sm:hidden" aria-hidden="true" />
            <div
              ref={popoverRef}
              role="dialog"
              aria-label="Alege intervalul"
              style={{ '--x': `${position.left}px`, '--y': `${position.top}px` } as CSSProperties}
              className="fixed left-1/2 top-1/2 z-50 w-max -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border-strong bg-surface-popover p-3 shadow-popover sm:absolute sm:left-[var(--x)] sm:top-[var(--y)] sm:translate-x-0 sm:translate-y-0"
            >
              <DateRangeCalendar from={range.from} to={range.to} onSelect={pickRange} />
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
