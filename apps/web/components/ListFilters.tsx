'use client';

import { useState, type ReactNode } from 'react';
import { FiltersToggle } from '@/components/FiltersToggle';
import { useIsMobile } from '@/hooks/useIsMobile';

/**
 * A list's search and selects. Phones start with them folded behind "Afișează
 * filtrele"; wider screens always show them.
 */
export function ListFilters({ children, className }: { children: ReactNode; className?: string }) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);

  return (
    <div className={className}>
      {isMobile && (
        <div className="flex justify-end">
          <FiltersToggle open={open} onToggle={() => setOpen((current) => !current)} />
        </div>
      )}
      {(!isMobile || open) && <div className={isMobile ? 'mt-3' : undefined}>{children}</div>}
    </div>
  );
}
