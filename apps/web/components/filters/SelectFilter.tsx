'use client';

import { SelectField } from '@/components/SelectField';
import type { SecondaryFilter } from './secondaryFilter';

/** A secondary filter as a compact dropdown, tinted while it narrows the list. */
export function SelectFilter({ filter }: { filter: SecondaryFilter }) {
  return (
    <SelectField
      id={`${filter.id}-select`}
      label={filter.label}
      value={filter.value}
      options={filter.options}
      onChange={filter.onChange}
      variant={filter.value === filter.defaultValue ? 'toolbar' : 'toolbar-active'}
    />
  );
}
