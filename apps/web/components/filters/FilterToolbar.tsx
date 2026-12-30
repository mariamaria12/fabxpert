'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { usePopoverDismiss } from '@/hooks/usePopoverDismiss';
import { ActiveFilterChip } from './ActiveFilterChip';
import {
  FILTER_ACTIVE_CLASS,
  FILTER_CONTROL_HEIGHT_CLASS,
  FILTER_FOCUS_CLASS,
} from './filterControlStyles';
import type { SecondaryFilter } from './secondaryFilter';
import { SegmentedControl } from './SegmentedControl';
import { SelectFilter } from './SelectFilter';

/**
 * A page's filters in one row, laid out by the width the toolbar really has,
 * not the window's: the sidebar takes a different share on every device.
 *
 * - under 31rem: `primary` full width, then `range` with the "Filtre" button
 * - from 31rem: all three on one row
 * - from 37rem: the secondary filters as dropdowns on the right
 *
 * Both forms of the secondary filters are always mounted and CSS picks one, so
 * folding or rotating a device changes nothing but the layout.
 */
export function FilterToolbar({
  primary,
  range,
  secondaryFilters,
  className = '',
}: {
  primary: ReactNode;
  range: ReactNode;
  secondaryFilters: SecondaryFilter[];
  className?: string;
}) {
  const [panelOpen, setPanelOpen] = useState(false);
  const panelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  usePopoverDismiss(panelOpen, () => setPanelOpen(false), buttonRef, panelRef);

  const hasSecondary = secondaryFilters.length > 0;
  const active = secondaryFilters.filter((filter) => filter.value !== filter.defaultValue);

  return (
    // z-index: a container is its own stacking context, and the panel hangs over the page.
    <div className={`@container relative z-20 ${className}`}>
      <div className="relative flex flex-wrap items-center gap-2 @min-[31rem]:flex-nowrap">
        <div className="w-full @min-[31rem]:w-auto">{primary}</div>
        <div className="min-w-0 flex-1 @min-[31rem]:w-52 @min-[31rem]:flex-initial">{range}</div>

        {hasSecondary && (
          <>
            <button
              ref={buttonRef}
              type="button"
              aria-expanded={panelOpen}
              aria-controls={panelId}
              aria-label={active.length > 0 ? `Filtre, ${active.length} active` : 'Filtre'}
              title="Filtre"
              onClick={() => setPanelOpen((current) => !current)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors @min-[31rem]:ml-auto @min-[37rem]:hidden ${FILTER_CONTROL_HEIGHT_CLASS} ${FILTER_FOCUS_CLASS} ${
                active.length > 0
                  ? FILTER_ACTIVE_CLASS
                  : 'border-transparent bg-surface-raised text-text-secondary hover:text-text-primary'
              }`}
            >
              <i className="ti ti-filter text-sm" aria-hidden="true" />
              <span className="hidden @min-[19rem]:inline">Filtre</span>
              {active.length > 0 && (
                <span className="flex size-4 items-center justify-center rounded-full bg-accent text-[10px] tabular-nums text-accent-contrast">
                  {active.length}
                </span>
              )}
            </button>

            <div className="ml-auto hidden items-center gap-4 @min-[37rem]:flex">
              {secondaryFilters.map((filter) => (
                <SelectFilter key={filter.id} filter={filter} />
              ))}
            </div>
          </>
        )}

        {hasSecondary && panelOpen && (
          <div
            ref={panelRef}
            id={panelId}
            role="group"
            aria-label="Filtre"
            className="absolute right-0 top-full mt-1.5 w-full max-w-xs space-y-4 rounded-lg border border-border-strong bg-surface-popover p-4 shadow-popover @min-[37rem]:hidden"
          >
            {secondaryFilters.map((filter) => (
              <div key={filter.id}>
                <p className="mb-1.5 text-xs font-medium text-text-secondary">{filter.label}</p>
                <SegmentedControl
                  label={filter.label}
                  options={filter.options}
                  value={filter.value}
                  onChange={filter.onChange}
                  className="ring-1 ring-inset ring-border"
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {active.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2 @min-[37rem]:hidden">
          {active.map((filter) => (
            <ActiveFilterChip
              key={filter.id}
              label={filter.label}
              value={filter.options.find((option) => option.id === filter.value)?.label ?? ''}
              onRemove={() => filter.onChange(filter.defaultValue)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
