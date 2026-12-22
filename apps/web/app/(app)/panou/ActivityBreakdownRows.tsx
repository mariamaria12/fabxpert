'use client';

import type { Period, ProjectSummaryActivityRow } from '@fabxpert/shared';
import { formatProjectProgress } from '@fabxpert/shared';
import Link from 'next/link';
import { formatDurationMinutes } from '@/app/(app)/timesheets/timesheetFormat';
import { formatProjectWeight } from '@/utils/projectWeight';
import {
  buildActivityTimesheetListHref,
  PANOU_PATH,
  PROJECTS_PATH,
} from '@/utils/timesheetListNavigation';
import { PanouActivityProgressBar } from './PanouActivityProgressBar';
import { writePanouReturnPoint, type PanouReturnPoint } from './panouReturnPoint';

/**
 * Name | percent | bar | pieces | hours. Every row feeds cells into this one
 * grid rather than owning its own, so the bars line up down the column no
 * matter how wide a row's piece count or duration happens to be. The plain
 * class is a hook for globals.css: the enlarged pinned cards widen the numeric
 * columns there, and phones drop the name onto a line of its own.
 */
const BREAKDOWN_GRID =
  'panou-breakdown-grid grid grid-cols-[minmax(0,1fr)_2.25rem_3.5rem_auto_auto] items-center gap-x-2 gap-y-2';

/** First cell of a row — the one phones give a full line to. */
const NAME_CELL = 'panou-breakdown-name';

/** Separators and notes, which run the whole width at either column count. */
const FULL_ROW = 'panou-breakdown-full';

/**
 * A tracked activity on a project whose list was never imported has nothing to
 * report — an empty bar there would read as "no progress" rather than "no
 * list", so it falls back to the plain hours row.
 *
 * Absent counts as "nothing to report" too: web and API ship separately, so a
 * fresh page can be served rows from an API that predates this field.
 */
function hasAssemblyInfo(activity: ProjectSummaryActivityRow): boolean {
  const progress = activity.assemblyProgress;
  if (!progress) {
    return false;
  }

  return progress.piecesTotal > 0 || progress.piecesDone > 0;
}

/** Over-reported pieces fill the bar rather than overflow it; the fraction still shows the excess. */
function toPercent(done: number, total: number): number {
  return total > 0 ? Math.min(Math.round((done / total) * 100), 100) : 0;
}

/**
 * Tonnes lead once the list carries weights; a list without any falls back to
 * pieces. Absent weights (an API older than the web) read as "no weights".
 */
function progressFigures(progress: {
  piecesDone: number;
  piecesTotal: number;
  weightDoneKg?: number;
  weightTotalKg?: number;
  piecesManual?: number;
  weightManualKg?: number;
}): { percent: number; manualPercent: number; label: string; hasList: boolean } {
  const weightTotal = progress.weightTotalKg ?? 0;
  if (weightTotal > 0) {
    const weightDone = progress.weightDoneKg ?? 0;
    const weightManual = progress.weightManualKg ?? 0;
    return {
      percent: toPercent(weightDone, weightTotal),
      manualPercent: toPercent(weightManual, weightTotal),
      // The bar is aria-hidden, so the manual slice has to be readable here.
      label: `${formatProjectWeight(weightDone).replace(/ t$/, '')} / ${formatProjectWeight(weightTotal)}${
        weightManual > 0
          ? ` · ${formatProjectWeight(weightManual).replace(/ t$/, '')} extern`
          : ''
      }`,
      hasList: true,
    };
  }

  const hasList = progress.piecesTotal > 0;
  const piecesManual = progress.piecesManual ?? 0;
  return {
    percent: toPercent(progress.piecesDone, progress.piecesTotal),
    manualPercent: toPercent(piecesManual, progress.piecesTotal),
    label: hasList
      ? `${progress.piecesDone} / ${progress.piecesTotal} buc.${
          piecesManual > 0 ? ` · ${piecesManual} extern` : ''
        }`
      : `${progress.piecesDone} buc.`,
    hasList,
  };
}

function ActivityDot({ color }: { color: string | null }) {
  return (
    <span
      className="size-1.5 shrink-0 rounded-full"
      style={{ backgroundColor: color ?? 'var(--color-border-subtle)' }}
      aria-hidden="true"
    />
  );
}

/** Where an activity's name leads: the pontaje behind its hours. */
export type ActivityTimesheetsLink = {
  projectId: string;
  /** The period the hours beside the name were counted over. */
  period: Period;
  /** Where Back should land: this project, on the card or row it was opened from. */
  returnPoint?: PanouReturnPoint;
};

/**
 * The activity's dot and name. With a link it opens that activity's pontaje on
 * the project, and a chevron shows on hover to say so; hours logged without an
 * activity have nothing to filter on and stay plain text.
 */
function ActivityName({
  activity,
  timesheets,
}: {
  activity: ProjectSummaryActivityRow;
  timesheets?: ActivityTimesheetsLink;
}) {
  if (!timesheets || !activity.activityId) {
    return (
      <div className={`${NAME_CELL} flex min-w-0 items-center gap-2`}>
        <ActivityDot color={activity.activityColor} />
        <span className="truncate text-xs text-text-secondary">{activity.activityName}</span>
      </div>
    );
  }

  return (
    <Link
      href={buildActivityTimesheetListHref({
        projectId: timesheets.projectId,
        activityId: activity.activityId,
        period: timesheets.period,
        returnTo: timesheets.returnPoint?.source === 'projects' ? PROJECTS_PATH : PANOU_PATH,
      })}
      title={`Vezi pontajele pe ${activity.activityName}`}
      onClick={() => {
        if (timesheets.returnPoint) {
          writePanouReturnPoint(timesheets.returnPoint);
        }
      }}
      className={`${NAME_CELL} group flex min-w-0 items-center gap-2`}
    >
      <ActivityDot color={activity.activityColor} />
      <span className="truncate text-xs text-text-secondary transition-colors group-hover:text-text-primary">
        {activity.activityName}
      </span>
      <i
        className="ti ti-chevron-right shrink-0 text-xs text-text-muted opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
        aria-hidden="true"
      />
    </Link>
  );
}

/** Pieces closed on the project's list, with the period's hours beside them. Same colors as the hours rows so the two halves read as one list. */
function AssemblyActivityCells({
  activity,
  timesheets,
}: {
  activity: ProjectSummaryActivityRow;
  timesheets?: ActivityTimesheetsLink;
}) {
  const progress = activity.assemblyProgress;
  if (!progress) {
    return null;
  }

  const { percent, manualPercent, label, hasList } = progressFigures(progress);

  return (
    <>
      <ActivityName activity={activity} timesheets={timesheets} />
      <span className="text-right text-[11px] tabular-nums text-text-muted">
        {hasList ? `${percent}%` : ''}
      </span>
      <PanouActivityProgressBar
        className="w-full"
        color={activity.activityColor}
        percent={percent}
        manualPercent={manualPercent}
      />
      <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-text-muted">
        {label}
      </span>
      <span className="text-right font-mono text-[11px] tabular-nums text-text-muted">
        {formatDurationMinutes(activity.minutes)}
      </span>
    </>
  );
}

/** Everything not tracked assembly by assembly: the bar just compares hours. */
function ActivityHoursCells({
  activity,
  percent,
  timesheets,
}: {
  activity: ProjectSummaryActivityRow;
  percent: number;
  timesheets?: ActivityTimesheetsLink;
}) {
  return (
    <>
      <ActivityName activity={activity} timesheets={timesheets} />
      <span className="panou-breakdown-hours-blank" aria-hidden="true" />
      <PanouActivityProgressBar
        className="panou-breakdown-hours-bar w-full"
        color={activity.activityColor}
        percent={percent}
      />
      <span className="panou-breakdown-hours-blank" aria-hidden="true" />
      <span className="panou-breakdown-hours-total text-right font-mono text-[11px] tabular-nums text-text-muted">
        {formatDurationMinutes(activity.minutes)}
      </span>
    </>
  );
}

/**
 * The project's progress — the same figure as on the card, not the average of
 * the rows above: each piece counts with a fixed part on top of its weight,
 * each activity with its calibrated share, and a line reported past its
 * quantity stops at it. Only the hand-ticked slice of the bar is read off the
 * tonnes above, as the share of the done work nobody pontaged.
 */
function AssemblyTotalCells({
  activities,
  progressPercent,
}: {
  activities: ProjectSummaryActivityRow[];
  progressPercent: number;
}) {
  const sum = (pick: (progress: NonNullable<ProjectSummaryActivityRow['assemblyProgress']>) => number) =>
    activities.reduce(
      (total, activity) => total + (activity.assemblyProgress ? pick(activity.assemblyProgress) : 0),
      0,
    );
  const weightDone = sum((progress) => progress.weightDoneKg ?? 0);
  const piecesDone = sum((progress) => progress.piecesDone);
  const manualShare =
    weightDone > 0
      ? sum((progress) => progress.weightManualKg ?? 0) / weightDone
      : piecesDone > 0
        ? sum((progress) => progress.piecesManual ?? 0) / piecesDone
        : 0;

  return (
    <>
      <span
        className={`${NAME_CELL} truncate pl-[14px] text-xs text-text-muted`}
        title="Aceeași cifră ca pe card: fiecare bucată contează cu greutatea ei plus o parte fixă, iar activitățile au ponderi diferite — nu e media rândurilor de mai sus."
      >
        Progres total ansamble
      </span>
      <span className="text-right text-[11px] tabular-nums text-text-muted">
        {formatProjectProgress(progressPercent)}
      </span>
      <PanouActivityProgressBar
        className="w-full"
        color="var(--color-success-icon)"
        percent={progressPercent}
        manualPercent={progressPercent * manualShare}
      />
      <span aria-hidden="true" />
      <span aria-hidden="true" />
    </>
  );
}

/** Lines the tonnes leave out. Same for every activity, so it is said once. */
function WithoutWeightNote({ activities }: { activities: ProjectSummaryActivityRow[] }) {
  const count = Math.max(
    0,
    ...activities.map((activity) => activity.assemblyProgress?.assembliesWithoutWeight ?? 0),
  );
  if (count === 0) {
    return null;
  }

  return (
    <span className={`${FULL_ROW} text-[10px] text-warning-text`}>
      {count === 1
        ? 'Un ansamblu nu are greutate pe bucată'
        : `${count} ansamble nu au greutate pe bucată`}{' '}
      — tonele sunt parțiale.
    </span>
  );
}

export function ActivityBreakdownRows({
  activities,
  progressPercent,
  timesheets,
}: {
  activities: ProjectSummaryActivityRow[];
  /** The project's progress (see projectProgressPercent); null hides the total line. */
  progressPercent: number | null;
  /** Makes each activity a link to its pontaje; left out, the names are plain text. */
  timesheets?: ActivityTimesheetsLink;
}) {
  const assemblyActivities = activities.filter(hasAssemblyInfo);
  const hoursActivities = activities.filter((activity) => !hasAssemblyInfo(activity));

  // Scaled against the plain rows only — an assembly row's hours would
  // otherwise flatten every bar below it.
  const maxActivityMinutes = Math.max(...hoursActivities.map((activity) => activity.minutes), 1);

  return (
    <div className={BREAKDOWN_GRID}>
      {assemblyActivities.length > 0 && (
        <>
          <span className={`${NAME_CELL} text-[10px] uppercase tracking-wide text-text-muted`}>
            Activitate
          </span>
          <span className="panou-breakdown-progress-head col-span-3 text-[10px] uppercase tracking-wide text-text-muted">
            Progres
          </span>
          <span className="text-right text-[10px] uppercase tracking-wide text-text-muted">
            Logat
          </span>

          {assemblyActivities.map((activity) => (
            <AssemblyActivityCells
              key={activity.activityId ?? 'none'}
              activity={activity}
              timesheets={timesheets}
            />
          ))}

          {assemblyActivities.length > 1 && progressPercent !== null && (
            <>
              <hr className={`${FULL_ROW} border-t border-border-subtle`} />
              <AssemblyTotalCells
                activities={assemblyActivities}
                progressPercent={progressPercent}
              />
            </>
          )}

          <WithoutWeightNote activities={assemblyActivities} />
        </>
      )}

      {assemblyActivities.length > 0 && hoursActivities.length > 0 && (
        <hr className={`${FULL_ROW} border-t border-border-subtle`} />
      )}

      {hoursActivities.map((activity) => (
        <ActivityHoursCells
          key={activity.activityId ?? 'none'}
          activity={activity}
          percent={Math.round((activity.minutes / maxActivityMinutes) * 100)}
          timesheets={timesheets}
        />
      ))}
    </div>
  );
}
