'use client';

import { formatPersonName, getPersonSummary, type PersonSummaryPersonRow } from '@fabxpert/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { TimesheetExportPanel } from '@/app/(app)/timesheets/TimesheetExportPanel';
import { formatDurationMinutes } from '@/app/(app)/timesheets/timesheetFormat';
import { PersonName } from '@/components/PersonAvatar';
import { apiErrorToastMessage } from '@/utils/apiToastMessage';
import { useRegisterPanouRefetch } from '../PanouRefreshContext';
import { PersonBreakdownRows } from './PersonBreakdownRows';
import { PersonTimesheetDaysPanel } from './PersonTimesheetDaysPanel';
import { usePanouDashboard } from './PanouDashboardContext';
import { PANOU_PERSON_GROUPS } from './panouPersonGroups';

function PersonHoursCard({
  person,
  expanded,
  onToggle,
  onEdit,
}: {
  person: PersonSummaryPersonRow;
  expanded: boolean;
  onToggle: () => void;
  onEdit: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-card">
      <div className="flex items-center">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-surface-raised/60"
        >
          <PersonName
            person={person}
            className="min-w-0 flex-1"
            nameClassName="text-sm font-medium text-text-primary"
          />
          <div className="flex shrink-0 items-center gap-3">
            <div className="text-right">
              <p className="font-mono text-xs font-medium tabular-nums text-text-primary">
                {formatDurationMinutes(person.totalMinutes)}
              </p>
              <p className="text-[10px] text-text-muted">total logat</p>
            </div>
            <i
              className={`ti ${expanded ? 'ti-chevron-up' : 'ti-chevron-down'} text-base text-text-muted`}
              aria-hidden="true"
            />
          </div>
        </button>
        <button
          type="button"
          onClick={onEdit}
          aria-label={`Editează pontajele lui ${formatPersonName(person)}`}
          title="Editează pontajele"
          className="mr-2 shrink-0 rounded p-1.5 text-text-muted transition-colors hover:bg-surface-raised hover:text-text-primary"
        >
          <i className="ti ti-pencil text-base" aria-hidden="true" />
        </button>
      </div>

      {expanded && (
        <div className="border-t border-border-subtle px-4 py-3">
          <PersonBreakdownRows activities={person.activities} />
        </div>
      )}
    </div>
  );
}

export function PanouPeopleView() {
  const { period, periodReady } = usePanouDashboard();
  const [persons, setPersons] = useState<PersonSummaryPersonRow[]>([]);
  // Tracks the closed ones, not the open ones: cards start expanded, and a
  // refresh bringing in new people can't silently collapse them.
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [editPerson, setEditPerson] = useState<PersonSummaryPersonRow | null>(null);

  const loadSeqRef = useRef(0);
  const loadSummary = useCallback(
    async (background = false) => {
      if (!background) {
        setLoading(true);
      }
      setError(null);

      // A newer load (another period or filter) may have started; only the latest one lands.
      const seq = ++loadSeqRef.current;
      try {
        const response = await getPersonSummary(period);
        if (seq === loadSeqRef.current) {
          setPersons(response.persons);
        }
      } catch (caught) {
        if (seq === loadSeqRef.current) {
          setError(apiErrorToastMessage(caught));
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [period],
  );

  useEffect(() => {
    if (!periodReady) {
      return;
    }
    void loadSummary();
  }, [loadSummary, period, periodReady]);

  const refetchSummary = useCallback(async () => {
    if (!periodReady) {
      return;
    }
    await loadSummary(true);
  }, [loadSummary, periodReady]);

  useRegisterPanouRefetch('panou-people', refetchSummary);

  function toggleExpanded(personId: string) {
    setCollapsedIds((current) => {
      const next = new Set(current);
      if (next.has(personId)) {
        next.delete(personId);
      } else {
        next.add(personId);
      }
      return next;
    });
  }

  const showEmptyState = !loading && !error && persons.length === 0;
  const waitingForCustomRange = !periodReady;

  return (
    <section className="mt-6">
      <div className="mb-3 flex justify-end">
        <button
          type="button"
          onClick={() => setExportOpen(true)}
          className="inline-flex items-center gap-2 rounded-md border border-border px-4 py-2 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
        >
          <i className="ti ti-file-spreadsheet text-base" aria-hidden="true" />
          Export Excel
        </button>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-4 rounded-md border border-border-subtle bg-[var(--color-toast-error-bg)] px-4 py-3">
          <p className="text-sm text-danger">{error}</p>
          <button
            type="button"
            onClick={() => void refetchSummary()}
            className="shrink-0 rounded-md border border-border px-3 py-1.5 text-sm text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
          >
            Reîncearcă
          </button>
        </div>
      )}

      {waitingForCustomRange && (
        <p className="text-sm text-text-muted">Selectează intervalul de date.</p>
      )}

      {loading && persons.length === 0 && !error && !waitingForCustomRange && (
        <p className="text-sm text-text-muted">Se încarcă…</p>
      )}

      {showEmptyState && (
        <p className="text-sm text-text-muted">Nimeni nu a pontat în perioada selectată.</p>
      )}

      {persons.length > 0 && (
        <div className="space-y-6">
          {PANOU_PERSON_GROUPS.map(({ group, title }) => {
            const rows = persons.filter((person) => person.group === group);

            return (
              <div key={group}>
                <h3 className="mb-2 flex items-baseline gap-2 text-sm font-semibold text-text-primary">
                  {title}
                  <span className="text-xs font-normal tabular-nums text-text-muted">
                    {rows.length}
                  </span>
                </h3>

                {rows.length === 0 ? (
                  <p className="text-sm text-text-muted">
                    Nimeni din această categorie nu a pontat în perioada selectată.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {rows.map((person) => (
                      <PersonHoursCard
                        key={person.id}
                        person={person}
                        expanded={!collapsedIds.has(person.id)}
                        onToggle={() => toggleExpanded(person.id)}
                        onEdit={() => setEditPerson(person)}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {editPerson && (
        <PersonTimesheetDaysPanel
          personId={editPerson.id}
          personName={formatPersonName(editPerson)}
          period={period}
          onClose={() => setEditPerson(null)}
          onSaved={() => void refetchSummary()}
        />
      )}

      {exportOpen && (
        <TimesheetExportPanel
          open
          initialPeriod={period}
          onClose={() => setExportOpen(false)}
        />
      )}
    </section>
  );
}
