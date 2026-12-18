import {
  ApiError,
  buildLeaveCalendarMonths,
  countInclusiveLeaveDays,
  formatLeaveDayRange,
  formatPollDeadline,
  groupLeaveDays,
  isPublicHoliday,
  isWorkingDate,
  listDayKeys,
  parseWorkDateString,
  previewLeaveCalendar,
  workDateToDayKey,
} from '@fabxpert/shared';
import type { AnswerLeaveCalendarResponse, LeaveCalendarDto, PollDto } from '@fabxpert/shared';
import { useEffect, useMemo, useState } from 'react';

interface LeaveCalendarPollScreenProps {
  poll: PollDto;
  /** Whose balance and leave the preview shows. */
  personId: string;
  /** Set when the poll is already saved, so the person's answers to it show as such. */
  savedPollId?: string;
  /** The pick landed — the poll comes back with its answered state. */
  onAnswered: (poll: PollDto) => void;
  /** Left without sending. */
  onDismiss?: () => void;
}

const WEEKDAY_LABELS = ['L', 'Ma', 'Mi', 'J', 'V', 'S', 'D'];

function loadCalendar(
  from: string,
  to: string,
  personId: string,
  savedPollId: string | undefined,
): Promise<LeaveCalendarDto> {
  return previewLeaveCalendar({ personId, from, to, pollId: savedPollId });
}

function daysOf(requests: LeaveCalendarDto['requests']): Set<string> {
  const days = new Set<string>();
  for (const request of requests) {
    for (const day of listDayKeys(request.startDate, request.endDate)) {
      days.add(day);
    }
  }
  return days;
}

/**
 * Admin preview: nothing is saved. The answer is played back locally the way
 * `PollLeaveCalendarService.answer` does it — the same days kept, the same
 * runs, the same refusal of a day already on leave — so the admin sees what
 * the employee would.
 */
async function submitDays(
  poll: PollDto,
  days: string[],
  calendar: LeaveCalendarDto,
): Promise<AnswerLeaveCalendarResponse> {
  const replaceable = (request: LeaveCalendarDto['requests'][number]) =>
    request.fromThisPoll && request.status === 'IN_ASTEPTARE';
  const live = calendar.requests.filter((request) => request.status !== 'RESPINS');
  // Days covered by leave that stays: approved answers and anything made elsewhere.
  const kept = daysOf(live.filter((request) => !replaceable(request)));
  const keptFromThisPoll = daysOf(
    live.filter((request) => request.fromThisPoll && request.status === 'APROBAT'),
  );

  const newDays = days.filter((day) => !keptFromThisPoll.has(day));
  if (newDays.some((day) => kept.has(day))) {
    throw new ApiError(409, 'Leave already exists for one of the picked days');
  }

  const stays = calendar.requests.filter((request) => !replaceable(request));
  const added = groupLeaveDays(newDays, kept).map((run, index) => ({
    id: `preview-${index}`,
    startDate: run.startDate,
    endDate: run.endDate,
    status: 'IN_ASTEPTARE' as const,
    fromThisPoll: true,
  }));
  return {
    poll: {
      ...poll,
      hasAnswered: added.length > 0 || stays.some((request) => request.fromThisPoll),
    },
    calendar: { ...calendar, requests: [...stays, ...added] },
  };
}

function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6 6l12 12M18 6L6 18"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function formatDayCount(count: number): string {
  return count === 1 ? '1 zi' : `${count} zile`;
}

/** Working days of a request, one key each. */
function workingDaysOf(startDate: string, endDate: string): string[] {
  return listDayKeys(startDate, endDate).filter((day) => isWorkingDate(parseWorkDateString(day)));
}

/**
 * A leave calendar poll: the employee taps the days they want off inside the
 * poll's window and the pick goes out as pending leave requests. It never
 * blocks the app — it can be closed and reopened from the home banner.
 */
export function LeaveCalendarPollScreen({
  poll,
  personId,
  savedPollId,
  onAnswered,
  onDismiss,
}: LeaveCalendarPollScreenProps) {
  const [calendar, setCalendar] = useState<LeaveCalendarDto | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [initial, setInitial] = useState<Set<string>>(new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentPoll, setSentPoll] = useState<PollDto | null>(null);

  const from = poll.calendarStartsOn ?? '';
  const to = poll.calendarEndsOn ?? '';

  function applyCalendar(next: LeaveCalendarDto) {
    const pending = next.requests
      .filter((request) => request.fromThisPoll && request.status === 'IN_ASTEPTARE')
      .flatMap((request) => workingDaysOf(request.startDate, request.endDate));
    setCalendar(next);
    setSelected(new Set(pending));
    setInitial(new Set(pending));
  }

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    loadCalendar(from, to, personId, savedPollId)
      .then((next) => {
        if (!cancelled) {
          applyCalendar(next);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError(true);
        }
      });
    return () => {
      cancelled = true;
    };
    // The banner refetches polls when it opens one; a fresh object for the same
    // poll must not wipe what the user is picking.
  }, [from, to, personId, savedPollId]);

  const months = useMemo(() => (from && to ? buildLeaveCalendarMonths(from, to) : []), [from, to]);

  /** Days already off that the pick can't touch: approved answers, and leave made elsewhere. */
  const { approvedDays, takenDays, rejectedRanges } = useMemo(() => {
    const approved = new Set<string>();
    const taken = new Set<string>();
    const rejected: string[] = [];
    for (const request of calendar?.requests ?? []) {
      if (request.status === 'RESPINS') {
        if (request.fromThisPoll) {
          rejected.push(formatLeaveDayRange(request.startDate, request.endDate));
        }
        continue;
      }
      if (request.fromThisPoll && request.status === 'IN_ASTEPTARE') {
        continue;
      }
      const target = request.fromThisPoll ? approved : taken;
      for (const day of listDayKeys(request.startDate, request.endDate)) {
        target.add(day);
      }
    }
    return { approvedDays: approved, takenDays: taken, rejectedRanges: rejected };
  }, [calendar]);

  const runs = useMemo(
    () => groupLeaveDays([...selected], new Set([...takenDays, ...approvedDays])),
    [selected, takenDays, approvedDays],
  );

  const selectedByYear = useMemo(() => {
    const counts = new Map<number, number>();
    for (const day of selected) {
      const year = Number(day.slice(0, 4));
      counts.set(year, (counts.get(year) ?? 0) + 1);
    }
    return counts;
  }, [selected]);

  const isOverBalance = (calendar?.balances ?? []).some(
    (balance) => balance.remainingDays - (selectedByYear.get(balance.year) ?? 0) < 0,
  );

  const hasChanges =
    selected.size !== initial.size || [...selected].some((day) => !initial.has(day));
  const todayKey = workDateToDayKey(new Date());

  function toggleDay(day: string) {
    setError(null);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(day)) {
        next.delete(day);
      } else {
        next.add(day);
      }
      return next;
    });
  }

  async function handleSubmit() {
    if (isSubmitting || !hasChanges || !calendar) {
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const result = await submitDays(poll, [...selected].sort(), calendar);
      applyCalendar(result.calendar);
      setSentPoll(result.poll);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        setError(
          caught.message === 'Leave already exists for one of the picked days'
            ? 'Ai deja o cerere de concediu într-una din zilele alese.'
            : 'Sondajul nu mai acceptă răspunsuri.',
        );
        return;
      }
      setError('Nu s-a putut trimite cererea. Încearcă din nou.');
    } finally {
      setIsSubmitting(false);
    }
  }

  if (sentPoll) {
    const requestedDays = runs.reduce(
      (sum, run) =>
        sum +
        countInclusiveLeaveDays(
          parseWorkDateString(run.startDate),
          parseWorkDateString(run.endDate),
        ),
      0,
    );
    return (
      <div className="poll-layer">
        <div className="poll-sheet">
          <p className="poll-eyebrow">Concediu</p>
          <h1 className="poll-title">
            {requestedDays > 0 ? 'Cererea a fost trimisă spre aprobare' : 'Cererea a fost retrasă'}
          </h1>
          {requestedDays > 0 ? (
            <ul className="leave-cal-runs">
              {runs.map((run) => (
                <li key={run.startDate} className="leave-cal-run">
                  <span>{formatLeaveDayRange(run.startDate, run.endDate)}</span>
                  <span className="leave-cal-run-count">
                    {formatDayCount(
                      countInclusiveLeaveDays(
                        parseWorkDateString(run.startDate),
                        parseWorkDateString(run.endDate),
                      ),
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="poll-meta">Nu mai ai zile cerute prin acest sondaj.</p>
          )}
          <p className="poll-meta">Poți schimba zilele cât timp cererea așteaptă aprobarea.</p>
          <button type="button" className="poll-submit" onClick={() => onAnswered(sentPoll)}>
            Închide
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="poll-layer">
      <div className="poll-sheet">
        <div className="poll-sheet-head">
          <p className="poll-eyebrow">Concediu</p>
          <button
            type="button"
            className="poll-close"
            aria-label="Închide calendarul"
            onClick={() => onDismiss?.()}
          >
            <CloseIcon />
          </button>
        </div>

        <h1 className="poll-title">{poll.title}</h1>
        {poll.description ? <p className="poll-description">{poll.description}</p> : null}
        <p className="poll-meta">
          Alege zilele libere între {formatLeaveDayRange(from, to)}
          {poll.closesOn ? ` · până pe ${formatPollDeadline(poll.closesOn)}` : ''}
        </p>

        {loadError ? (
          <p className="poll-error">
            Nu s-a putut încărca calendarul. Închide și încearcă din nou.
          </p>
        ) : !calendar ? (
          <p className="poll-meta">Se încarcă calendarul…</p>
        ) : (
          <>
            {poll.showLeaveBalance ? (
              <div className="leave-cal-balance">
                {calendar.balances.map((balance) => {
                  const picked = selectedByYear.get(balance.year) ?? 0;
                  const left = balance.remainingDays - picked;
                  return (
                    <div key={balance.year} className="leave-cal-balance-row">
                      <span className="leave-cal-balance-label">
                        Zile de concediu disponibile
                        {calendar.balances.length > 1 ? ` în ${balance.year}` : ''}
                      </span>
                      <span className="leave-cal-balance-value">
                        {balance.remainingDays}
                        {picked > 0 ? (
                          <span className={left < 0 ? 'leave-cal-left is-over' : 'leave-cal-left'}>
                            {' '}
                            → rămân {left}
                          </span>
                        ) : null}
                      </span>
                    </div>
                  );
                })}
                {isOverBalance ? (
                  <p className="leave-cal-over">
                    Ai ales mai multe zile decât ai disponibile. Cererea se trimite oricum, iar
                    decizia rămâne la aprobare.
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="leave-cal-legend">
              <span className="leave-cal-legend-item">
                <span className="leave-cal-swatch is-selected" />
                Ales
              </span>
              {poll.showPublicHolidays ? (
                <span className="leave-cal-legend-item">
                  <span className="leave-cal-swatch is-holiday" />
                  Sărbătoare legală
                </span>
              ) : null}
              {approvedDays.size > 0 ? (
                <span className="leave-cal-legend-item">
                  <span className="leave-cal-swatch is-approved" />
                  Aprobat
                </span>
              ) : null}
              {takenDays.size > 0 ? (
                <span className="leave-cal-legend-item">
                  <span className="leave-cal-swatch is-taken" />
                  Concediu deja cerut
                </span>
              ) : null}
            </div>

            {months.map((month) => (
              <section key={month.key} className="leave-cal-month">
                <h2 className="leave-cal-month-title">{month.label}</h2>
                <div className="leave-cal-grid" role="grid" aria-label={month.label}>
                  {WEEKDAY_LABELS.map((label) => (
                    <span key={label} className="leave-cal-weekday">
                      {label}
                    </span>
                  ))}
                  {month.weeks.flat().map((day, index) => {
                    if (!day) {
                      return <span key={`pad-${index}`} className="leave-cal-pad" />;
                    }

                    const date = parseWorkDateString(day);
                    const inWindow = day >= from && day <= to;
                    const isHoliday = isPublicHoliday(date);
                    const isWorking = isWorkingDate(date);
                    const isApproved = approvedDays.has(day);
                    const isTaken = takenDays.has(day);
                    const isSelected = selected.has(day);
                    const canPick = inWindow && isWorking && !isApproved && !isTaken;

                    const classes = ['leave-cal-day'];
                    if (!inWindow) classes.push('is-outside');
                    if (!isWorking) classes.push('is-off');
                    if (isHoliday && poll.showPublicHolidays) classes.push('is-holiday');
                    if (isApproved) classes.push('is-approved');
                    if (isTaken) classes.push('is-taken');
                    if (isSelected) classes.push('is-selected');
                    if (day === todayKey) classes.push('is-today');

                    return (
                      <button
                        key={day}
                        type="button"
                        className={classes.join(' ')}
                        disabled={!canPick || isSubmitting}
                        aria-pressed={isSelected}
                        aria-label={`${date.getDate()} ${month.label}${
                          isHoliday && poll.showPublicHolidays ? ', sărbătoare legală' : ''
                        }${isApproved ? ', aprobat' : ''}${isTaken ? ', concediu deja cerut' : ''}`}
                        onClick={() => toggleDay(day)}
                      >
                        {date.getDate()}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}

            {runs.length > 0 ? (
              <ul className="leave-cal-runs">
                {runs.map((run) => (
                  <li key={run.startDate} className="leave-cal-run">
                    <span>{formatLeaveDayRange(run.startDate, run.endDate)}</span>
                    <span className="leave-cal-run-count">
                      {formatDayCount(
                        countInclusiveLeaveDays(
                          parseWorkDateString(run.startDate),
                          parseWorkDateString(run.endDate),
                        ),
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="poll-meta">Atinge zilele în care vrei concediu.</p>
            )}

            {rejectedRanges.length > 0 ? (
              <p className="poll-meta">Respins: {rejectedRanges.join(', ')}</p>
            ) : null}
            {poll.hasAnswered ? (
              <p className="poll-meta">
                Zilele în așteptare se pot schimba; cele aprobate rămân cum sunt.
              </p>
            ) : null}
          </>
        )}

        {error ? <p className="poll-error">{error}</p> : null}

        <button
          type="button"
          className="poll-submit"
          disabled={!calendar || isSubmitting || !hasChanges}
          onClick={() => void handleSubmit()}
        >
          {isSubmitting
            ? 'Se trimite…'
            : selected.size === 0 && initial.size > 0
              ? 'Retrage cererea'
              : initial.size > 0
                ? 'Salvează zilele'
                : 'Trimite cererea'}
        </button>
      </div>
    </div>
  );
}
