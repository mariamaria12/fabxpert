'use client';

import type { ReactNode } from 'react';
import { InfoNote } from '@/components/InfoNote';

/** The card every Rapoarte block sits in — one title, one optional hint. */
export function SectionCard({
  title,
  hint,
  info,
  className,
  children,
}: {
  title: string;
  hint?: ReactNode;
  /** How to read the section, in a note beside the title. */
  info?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section className={`rounded-lg border border-border-subtle bg-surface p-3 ${className ?? ''}`}>
      <header className={`flex items-baseline justify-between gap-2 ${children ? 'mb-2' : ''}`}>
        <div className="flex items-center gap-1.5">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
            {title}
          </h2>
          {info && <InfoNote label={title}>{info}</InfoNote>}
        </div>
        {hint && <span className="shrink-0 text-[10px] text-text-muted">{hint}</span>}
      </header>
      {children}
    </section>
  );
}

/** One headline figure, with what it measures above it. */
export function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-border-subtle bg-surface px-3 py-2">
      <div className="truncate text-[11px] leading-tight text-text-muted">{label}</div>
      <div className="mt-0.5 flex items-baseline gap-1.5">
        <span className="text-2xl font-semibold tabular-nums leading-none text-text-primary">
          {value}
        </span>
        {sub && <span className="text-[10px] text-text-muted">{sub}</span>}
      </div>
    </div>
  );
}

export function EmptyHint({ children }: { children: ReactNode }) {
  return <p className="py-4 text-center text-xs text-text-muted">{children}</p>;
}

/**
 * A track with a filled span. `pct` may go past 100 — the fill stops at the
 * track's end while the label keeps the real figure, so an over-reported step
 * is flagged instead of silently trimmed.
 */
export function Bar({
  pct,
  color,
  trackColor,
  className,
}: {
  pct: number;
  color: string;
  /** Colours the unfilled part too, when the whole track stands for a quantity. */
  trackColor?: string;
  className?: string;
}) {
  const width = Math.min(Math.max(pct, pct > 0 ? 2 : 0), 100);
  return (
    <span
      className={`relative block h-1.5 overflow-hidden rounded-full ${trackColor ? '' : 'bg-surface-raised'} ${className ?? ''}`}
      style={trackColor ? { backgroundColor: trackColor } : undefined}
    >
      <span
        className="absolute inset-y-0 left-0 rounded-full"
        style={{ width: `${width}%`, backgroundColor: color }}
      />
    </span>
  );
}
