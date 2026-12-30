'use client';

/** How many filters narrow the list: each argument that is set counts as one. */
export function countActiveFilters(...filters: unknown[]): number {
  return filters.filter(Boolean).length;
}

/**
 * Phone-only show/hide control for a list's search + filters. Pages render it
 * in their header row so it lines up with the primary action button. The count
 * tells a list narrowed by a folded filter from a short one.
 */
export function FiltersToggle({
  open,
  onToggle,
  activeCount = 0,
  className,
}: {
  open: boolean;
  onToggle: () => void;
  activeCount?: number;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className={`inline-flex items-center gap-1 text-xs font-medium text-accent transition-opacity hover:opacity-80 ${className ?? ''}`}
    >
      <i className="ti ti-filter text-sm" aria-hidden="true" />
      {/* One text, so the count wraps with it instead of widening the row. */}
      <span>
        {open ? 'Ascunde filtrele' : 'Afișează filtrele'}
        {activeCount > 0 && (
          <span className="tabular-nums">
            {` (${activeCount}`}
            <span className="sr-only"> active</span>)
          </span>
        )}
      </span>
      <i
        className={`ti ${open ? 'ti-chevron-up' : 'ti-chevron-down'} text-sm`}
        aria-hidden="true"
      />
    </button>
  );
}
