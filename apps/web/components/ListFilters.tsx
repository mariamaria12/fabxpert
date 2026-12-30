'use client';

import { useState, type ReactNode } from 'react';
import { FiltersToggle } from '@/components/FiltersToggle';
import { useIsMobile } from '@/hooks/useIsMobile';

/**
 * A list's search and selects. Phones start with them folded behind "Afișează
 * filtrele", unless a link opened the page already filtered; wider screens
 * always show them.
 */
export function ListFilters({
  activeCount,
  children,
  className,
}: {
  /** From `countActiveFilters`; shown while the filters are folded or not. */
  activeCount: number;
  children: ReactNode;
  className?: string;
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(activeCount > 0);

  return (
    <div className={className}>
      {isMobile && (
        <div className="flex justify-end">
          <FiltersToggle
            open={open}
            onToggle={() => setOpen((current) => !current)}
            activeCount={activeCount}
          />
        </div>
      )}
      {(!isMobile || open) && <div className={isMobile ? 'mt-3' : undefined}>{children}</div>}
    </div>
  );
}
