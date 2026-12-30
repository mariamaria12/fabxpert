'use client';

import type { ProjectStatus } from '@fabxpert/shared';
import { useEffect, useState } from 'react';
import { useIsMobile } from '@/hooks/useIsMobile';
import { countActiveFilters, FiltersToggle } from '@/components/FiltersToggle';
import { InfoNote } from '@/components/InfoNote';
import { SearchableMultiSelect } from '@/components/SearchableMultiSelect';
import { SearchField } from '@/components/SearchField';
import {
  SearchableSelect,
  type SearchableSelectOption,
} from '@/components/SearchableSelect';
import {
  buildStableIndexMap,
  getRolePaletteColor,
} from '@/components/roleColors';
import { getProjectFormEmployeeRoles } from '@/utils/projectFormLookups';
import { VISIBILITY_EVERYONE_VALUE } from '@/utils/projectStatusFilter';

const READY_FOR_EXECUTION_OPTIONS: SearchableSelectOption[] = [
  { id: 'true', label: 'Da' },
  { id: 'false', label: 'Nu' },
];

export type ProjectListFiltersProps = {
  idPrefix: string;
  statusOptions: SearchableSelectOption[];
  statusValues: ProjectStatus[];
  onStatusChange: (values: ProjectStatus[]) => void;
  visibilityValues: string[];
  onVisibilityChange: (values: string[]) => void;
  /** `null` = no filter; `true`/`false` = only ready / not ready. */
  readyForExecution: boolean | null;
  onReadyForExecutionChange: (value: boolean | null) => void;
  /** Swaps the list to the internal projects; omit where they are never listed. */
  internalOnly?: {
    value: boolean;
    onChange: (value: boolean) => void;
  };
  /** Narrows the list to the projects offered under "Pe șantier"; omit to leave it out. */
  onSiteOnly?: {
    value: boolean;
    onChange: (value: boolean) => void;
  };
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
  };
  className?: string;
  /** Controlled mobile open state; when set, the built-in toggle is not rendered. */
  mobileOpen?: boolean;
};

export function ProjectListFilters({
  idPrefix,
  statusOptions,
  statusValues,
  onStatusChange,
  visibilityValues,
  onVisibilityChange,
  readyForExecution,
  onReadyForExecutionChange,
  internalOnly,
  onSiteOnly,
  search,
  className,
  mobileOpen,
}: ProjectListFiltersProps) {
  const isMobile = useIsMobile();
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [visibilityOptions, setVisibilityOptions] = useState<SearchableSelectOption[]>([
    { id: VISIBILITY_EVERYONE_VALUE, label: 'Toți' },
  ]);

  useEffect(() => {
    let cancelled = false;

    void getProjectFormEmployeeRoles()
      .then((roles) => {
        if (cancelled) {
          return;
        }

        const activeRoles = roles.filter((role) => role.isActive);
        const roleColorById = buildStableIndexMap(activeRoles);

        setVisibilityOptions([
          { id: VISIBILITY_EVERYONE_VALUE, label: 'Toți' },
          ...activeRoles.map((role) => ({
            id: role.id,
            label: role.name,
            color: getRolePaletteColor(roleColorById.get(role.id) ?? 0),
          })),
        ]);
      })
      .catch(() => {
        if (!cancelled) {
          setVisibilityOptions([{ id: VISIBILITY_EVERYONE_VALUE, label: 'Toți' }]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const filtersOpen = mobileOpen ?? mobileFiltersOpen;
  const showFilterControls = !isMobile || filtersOpen;

  const readyForExecutionValue =
    readyForExecution === null ? null : readyForExecution ? 'true' : 'false';

  // Collapsed on a phone with the toggle rendered by the page: nothing to show,
  // and an empty wrapper would still add its margin above the table.
  if (!showFilterControls && mobileOpen !== undefined) {
    return null;
  }

  return (
    <div className={className}>
      {/* Phones start collapsed so the list gets the screen; from `md` up the
          filters are always visible and the toggle never renders. */}
      {isMobile && mobileOpen === undefined && (
        <div className="flex justify-end">
          <FiltersToggle
            open={mobileFiltersOpen}
            activeCount={countActiveFilters(
              search?.value.trim(),
              statusValues.length,
              visibilityValues.length,
              readyForExecution !== null,
              internalOnly?.value,
              onSiteOnly?.value,
            )}
            onToggle={() => setMobileFiltersOpen((current) => !current)}
          />
        </div>
      )}

      {showFilterControls && search && (
        <div className="max-w-md">
          <SearchField
            id={`${idPrefix}-search`}
            value={search.value}
            onChange={search.onChange}
            placeholder={search.placeholder ?? 'Caută după denumire, cod sau client…'}
          />
        </div>
      )}

      {/* Phones: one filter per row — three across squeezed the fields and wrapped
          the labels. From `md` all three share a line, with "Gata de execuție" only
          as wide as its label needs. Plain utilities on purpose: an arbitrary
          grid-cols value glued to the `${}` below never reaches the stylesheet,
          because Tailwind's scanner stops extracting at the interpolation. */}
      {showFilterControls && (
      <div
        className={`${search ? 'mt-3 ' : ''}flex max-w-3xl flex-col gap-3 sm:flex-row sm:flex-wrap md:flex-nowrap`}
      >
        <div className="min-w-0 flex-1 sm:basis-64">
          <SearchableMultiSelect
            id={`${idPrefix}-status-filter`}
            label="Status"
            placeholder="Filtrează după status…"
            emptyMessage="Niciun status găsit."
            values={statusValues}
            options={statusOptions}
            onChange={(values) => onStatusChange(values as ProjectStatus[])}
          />
        </div>
        <div className="min-w-0 flex-1 sm:basis-64">
          <SearchableMultiSelect
            id={`${idPrefix}-visibility-filter`}
            label="Vizibil pentru"
            placeholder="Filtrează după vizibilitate…"
            emptyMessage="Nicio opțiune găsită."
            values={visibilityValues}
            options={visibilityOptions}
            onChange={onVisibilityChange}
          />
        </div>
        <div className="w-full shrink-0 sm:w-44">
          <SearchableSelect
            id={`${idPrefix}-ready-for-execution-filter`}
            label="Gata de execuție"
            placeholder="Toate"
            emptyMessage="Nicio opțiune găsită."
            value={readyForExecutionValue}
            options={READY_FOR_EXECUTION_OPTIONS}
            onChange={(value) => {
              if (value === 'true') {
                onReadyForExecutionChange(true);
                return;
              }
              if (value === 'false') {
                onReadyForExecutionChange(false);
                return;
              }
              onReadyForExecutionChange(null);
            }}
          />
        </div>
      </div>
      )}

      {showFilterControls && (internalOnly || onSiteOnly) && (
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
          {onSiteOnly && (
            <div className="flex items-center gap-1.5">
              <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
                <input
                  type="checkbox"
                  checked={onSiteOnly.value}
                  onChange={(event) => onSiteOnly.onChange(event.target.checked)}
                  className="size-4 rounded border-border accent-accent"
                />
                Pe șantier
              </label>
              <InfoNote label="Pe șantier">Doar proiectele oferite pe telefon la „Pe șantier”.</InfoNote>
            </div>
          )}
          {internalOnly && (
            <div className="flex items-center gap-1.5">
              <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
                <input
                  type="checkbox"
                  checked={internalOnly.value}
                  onChange={(event) => internalOnly.onChange(event.target.checked)}
                  className="size-4 rounded border-border accent-accent"
                />
                Interne
              </label>
              <InfoNote label="Interne">Doar proiectele pentru orele fără proiect.</InfoNote>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
