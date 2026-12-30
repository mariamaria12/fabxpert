'use client';

import { DateRangeFilter } from '@/components/filters/DateRangeFilter';
import { FilterToolbar } from '@/components/filters/FilterToolbar';
import { PeriodSegmentedControl } from '@/components/filters/PeriodSegmentedControl';
import type { SecondaryFilter } from '@/components/filters/secondaryFilter';
import { usePanouDashboard } from './PanouDashboardContext';

const READY_OPTIONS = [
  { id: 'all', label: 'Toate' },
  { id: 'yes', label: 'Da' },
  { id: 'no', label: 'Nu' },
];

/**
 * The filters under the metric cards: the period for the whole panou and, on
 * the projects view, "Gata de execuție".
 */
export function PanouToolbar() {
  const { activeView, period, setPeriod, readyForExecution, setReadyForExecution } =
    usePanouDashboard();

  const secondaryFilters: SecondaryFilter[] =
    activeView === 'projects'
      ? [
          {
            id: 'panou-ready-for-execution',
            label: 'Gata de execuție',
            value: readyForExecution === null ? 'all' : readyForExecution ? 'yes' : 'no',
            defaultValue: 'all',
            options: READY_OPTIONS,
            onChange: (value) => setReadyForExecution(value === 'all' ? null : value === 'yes'),
          },
        ]
      : [];

  return (
    <FilterToolbar
      className="mt-3"
      primary={<PeriodSegmentedControl value={period} onChange={setPeriod} />}
      range={<DateRangeFilter value={period} onChange={setPeriod} />}
      secondaryFilters={secondaryFilters}
    />
  );
}
