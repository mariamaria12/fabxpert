'use client';

import {
  getNoProjectHoursReport,
  type NoProjectActivityRow,
  type NoProjectHoursResponse,
} from '@fabxpert/shared';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { filterChipClassName } from '@/components/filterChipStyles';
import { apiErrorToastMessage } from '@/utils/apiToastMessage';
import { EmptyHint, Kpi, SectionCard } from './ReportSection';
import { paletteColor } from './reportColors';
import { formatHoursOneDecimal, formatMonthLabel, formatShare } from './reportsFormat';

const MONTH_OPTIONS = [3, 6, 12] as const;
const DEFAULT_MONTHS = 6;

/** An empty month reads as a dash, so the months with hours stand out. */
function HoursCell({ minutes, className }: { minutes: number; className: string }) {
  return (
    <td className={`py-1.5 pl-3 text-right tabular-nums ${className}`}>
      {minutes > 0 ? formatHoursOneDecimal(minutes) : <span className="text-text-muted">—</span>}
    </td>
  );
}

function ActivityRows({ rows, months }: { rows: NoProjectActivityRow[]; months: string[] }) {
  return rows.map((row, index) => (
    <tr key={row.activityId ?? 'none'} className="border-b border-border-subtle/60 last:border-0">
      <td className="py-1.5">
        <span className="flex items-center gap-1.5">
          <span
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: row.color ?? paletteColor(index) }}
            aria-hidden="true"
          />
          <span className="whitespace-nowrap text-text-primary">{row.activityName}</span>
        </span>
      </td>
      {row.minutesByMonth.map((minutes, monthIndex) => (
        <HoursCell
          key={months[monthIndex]}
          minutes={minutes}
          className="text-text-secondary"
        />
      ))}
      <HoursCell minutes={row.totalMinutes} className="font-medium text-text-primary" />
    </tr>
  ));
}

/** Split by project only when more than one has hours; one project needs no heading. */
function HoursTable({ report }: { report: NoProjectHoursResponse }) {
  // Web and API deploy separately: an API from before the split sends no projects.
  const projects = report.projects ?? [];

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border-subtle text-[11px] uppercase tracking-wide text-text-muted">
            <th className="py-1.5 text-left font-medium">Activitate</th>
            {report.months.map((month) => (
              <th key={month} className="whitespace-nowrap py-1.5 pl-3 text-right font-medium">
                {formatMonthLabel(month)}
              </th>
            ))}
            <th className="py-1.5 pl-3 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody>
          {projects.length > 1 ? (
            projects.map((project) => (
              <Fragment key={project.projectId}>
                <tr className="border-b border-border-subtle bg-surface-raised">
                  <th
                    scope="rowgroup"
                    className="whitespace-nowrap px-1.5 py-1.5 text-left font-medium text-text-primary"
                  >
                    {project.projectName}
                  </th>
                  {project.minutesByMonth.map((minutes, monthIndex) => (
                    <HoursCell
                      key={report.months[monthIndex]}
                      minutes={minutes}
                      className="font-medium text-text-primary"
                    />
                  ))}
                  <HoursCell
                    minutes={project.totalMinutes}
                    className="font-medium text-text-primary"
                  />
                </tr>
                <ActivityRows rows={project.activities} months={report.months} />
              </Fragment>
            ))
          ) : (
            <ActivityRows rows={report.activities} months={report.months} />
          )}
        </tbody>
        <tfoot>
          <tr className="border-t border-border text-text-primary">
            <td className="py-1.5 font-medium">Total</td>
            {report.minutesByMonth.map((minutes, monthIndex) => (
              <HoursCell
                key={report.months[monthIndex]}
                minutes={minutes}
                className="font-medium"
              />
            ))}
            <HoursCell minutes={report.totalMinutes} className="font-semibold" />
          </tr>
          <tr className="text-[11px] text-text-muted">
            <td className="whitespace-nowrap py-1.5">Din orele pontate</td>
            {report.minutesByMonth.map((minutes, monthIndex) => (
              <td key={report.months[monthIndex]} className="py-1.5 pl-3 text-right tabular-nums">
                {formatShare(minutes, report.loggedMinutesByMonth[monthIndex])}
              </td>
            ))}
            <td className="py-1.5 pl-3 text-right tabular-nums">
              {formatShare(report.totalMinutes, report.loggedMinutes)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Hours outside any job — what the other reports leave out. */
export function NoProjectHoursView() {
  const [months, setMonths] = useState<number>(DEFAULT_MONTHS);
  const [report, setReport] = useState<NoProjectHoursResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSeqRef = useRef(0);
  const loadReport = useCallback(async (selectedMonths: number) => {
    setLoading(true);
    setError(null);
    // Switching 3 → 12 months quickly must not leave the 3-month answer on screen.
    const seq = ++loadSeqRef.current;
    try {
      const response = await getNoProjectHoursReport(selectedMonths);
      if (seq === loadSeqRef.current) {
        setReport(response);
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
  }, []);

  useEffect(() => {
    void loadReport(months);
  }, [loadReport, months]);

  const topActivity = report?.activities[0] ?? null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {MONTH_OPTIONS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={months === option}
            onClick={() => setMonths(option)}
            className={filterChipClassName(months === option)}
          >
            <span className="font-medium">Ultimele {option} luni</span>
          </button>
        ))}
      </div>

      {loading && <p className="py-8 text-center text-sm text-text-muted">Se încarcă…</p>}

      {!loading && error && (
        <div className="flex items-center justify-between gap-4 rounded-md border border-border-subtle bg-[var(--color-toast-error-bg)] px-4 py-3">
          <p className="text-sm text-danger">{error}</p>
          <button
            type="button"
            onClick={() => void loadReport(months)}
            className="shrink-0 rounded-md border border-border px-3 py-1.5 text-sm text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
          >
            Reîncearcă
          </button>
        </div>
      )}

      {!loading && !error && report && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Kpi label="Ore fără proiect" value={formatHoursOneDecimal(report.totalMinutes)} />
            <Kpi
              label="Din orele pontate"
              value={formatShare(report.totalMinutes, report.loggedMinutes)}
            />
            <Kpi
              label="Media pe lună"
              value={formatHoursOneDecimal(report.totalMinutes / report.months.length)}
            />
            <Kpi
              label="Cele mai multe ore"
              value={topActivity ? formatHoursOneDecimal(topActivity.totalMinutes) : '—'}
              sub={topActivity?.activityName}
            />
          </div>

          <SectionCard
            title="Ore fără proiect, pe activitate și lună"
            info={
              <>
                Orele pontate pe proiectele interne, adică la „Fără proiect” și „Alt șantier” pe telefon,
                plus proiectele interne aflate pe șantier. Nu intră în celelalte rapoarte. Ultima lună e cea curentă, deci e încă în curs.
              </>
            }
            hint={`${formatMonthLabel(report.months[0])} – ${formatMonthLabel(report.months[report.months.length - 1])}`}
          >
            {report.activities.length === 0 ? (
              <EmptyHint>
                {report.internalProjectCount === 0
                  ? 'Nu există încă un proiect intern. Bifează „Proiect intern” pe un proiect, ca orele fără lucrare să aibă unde fi pontate.'
                  : 'Nicio oră pontată fără proiect în lunile alese.'}
              </EmptyHint>
            ) : (
              <HoursTable report={report} />
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}
