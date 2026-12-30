'use client';

import { FILTER_CONTROL_HEIGHT_CLASS, FILTER_FOCUS_CLASS } from './filterControlStyles';

export type SegmentOption<T extends string> = {
  id: T;
  label: string;
  /** Used where the toolbar is too narrow for `label`. */
  shortLabel?: string;
};

interface SegmentedControlProps<T extends string> {
  label: string;
  options: readonly SegmentOption<T>[];
  /** `null` highlights none. */
  value: T | null;
  onChange: (next: T) => void;
  className?: string;
}

/** A few options side by side in one shared container, all one tap away. */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  className = '',
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`flex rounded-md bg-surface-raised p-0.5 ${FILTER_CONTROL_HEIGHT_CLASS} ${className}`}
    >
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={selected}
            aria-label={option.shortLabel ? option.label : undefined}
            onClick={() => onChange(option.id)}
            className={`flex-1 whitespace-nowrap rounded px-2.5 text-xs font-medium transition-colors ${FILTER_FOCUS_CLASS} ${
              selected
                ? 'bg-accent text-accent-contrast'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            {option.shortLabel ? (
              <>
                <span className="@min-[39rem]:hidden">{option.shortLabel}</span>
                <span className="hidden @min-[39rem]:inline">{option.label}</span>
              </>
            ) : (
              option.label
            )}
          </button>
        );
      })}
    </div>
  );
}
