'use client';

import { FILTER_ACTIVE_CLASS, FILTER_FOCUS_CLASS } from './filterControlStyles';

/** A filter that is on, removed with one tap anywhere on it. */
export function ActiveFilterChip({
  label,
  value,
  onRemove,
}: {
  label: string;
  value: string;
  onRemove: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={`Șterge filtrul ${label}: ${value}`}
      className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs pointer-coarse:h-10 ${FILTER_ACTIVE_CLASS} ${FILTER_FOCUS_CLASS}`}
    >
      <span>
        {label}: <span className="font-medium">{value}</span>
      </span>
      <i className="ti ti-x text-sm" aria-hidden="true" />
    </button>
  );
}
