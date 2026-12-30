'use client';

import type { Period } from '@fabxpert/shared';
import { SegmentedControl, type SegmentOption } from './SegmentedControl';

type PresetKind = Exclude<Period['kind'], 'custom'>;

const PRESETS: readonly SegmentOption<PresetKind>[] = [
  { id: 'today', label: 'Azi' },
  { id: 'yesterday', label: 'Ieri' },
  { id: 'week', label: 'Săptămână', shortLabel: 'Săpt.' },
  { id: 'month', label: 'Lună' },
];

/** The period presets. None is highlighted while a custom range is on. */
export function PeriodSegmentedControl({
  value,
  onChange,
  className,
}: {
  value: Period;
  onChange: (period: Period) => void;
  className?: string;
}) {
  return (
    <SegmentedControl
      label="Perioadă"
      options={PRESETS}
      value={value.kind === 'custom' ? null : value.kind}
      onChange={(kind) => onChange({ kind })}
      className={className}
    />
  );
}
