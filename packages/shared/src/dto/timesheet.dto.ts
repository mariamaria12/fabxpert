import { z } from 'zod';
import { isCalendarDateString } from '../workDate';
import type { ProjectStatus, ProjectVisibleRoleDto } from './project.dto';

/** UUID-like id (accepts seed person ids with `p` prefix). */
const uuidSchema = z
  .string()
  .regex(
    /^([0-9a-f]{8}|p[0-9a-f]{7})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    'Invalid UUID format',
  );

const optionalNotes = z.string().optional();

const durationMinutesSchema = z.number().int().positive();

const workDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'workDate must be YYYY-MM-DD')
  .refine(isCalendarDateString, 'workDate must be a real calendar day');

/**
 * Which assemblies this entry covered, and how many pieces of each. Only
 * meaningful together with an activity — progress is reported per activity.
 */
export const timesheetAssemblyInputSchema = z.object({
  assemblyId: uuidSchema,
  quantityDone: z.number().int().positive(),
});

const assembliesSchema = z.array(timesheetAssemblyInputSchema);

export const createTimesheetSchema = z.object({
  projectId: uuidSchema,
  activityId: uuidSchema.optional(),
  workDate: workDateSchema.optional(),
  durationMinutes: durationMinutesSchema,
  notes: optionalNotes,
  personId: uuidSchema.optional(),
  assemblies: assembliesSchema.optional(),
});

export const updateTimesheetSchema = z
  .object({
    projectId: uuidSchema.optional(),
    activityId: uuidSchema.optional(),
    workDate: workDateSchema.optional(),
    durationMinutes: durationMinutesSchema.optional(),
    notes: optionalNotes,
    personId: uuidSchema.optional(),
    /** Replaces the whole set for this entry; [] clears it. */
    assemblies: assembliesSchema.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export type CreateTimesheetInput = z.infer<typeof createTimesheetSchema>;
export type UpdateTimesheetInput = z.infer<typeof updateTimesheetSchema>;
export type TimesheetAssemblyInput = z.infer<typeof timesheetAssemblyInputSchema>;

export type TimesheetPersonDto = {
  id: string;
  firstName: string;
  lastName: string;
};

export type TimesheetProjectDto = {
  id: string;
  name: string;
  code: string;
  denumireLucrare: string | null;
  color: string | null;
  company: {
    name: string;
  };
};

export type TimesheetActivityDto = {
  id: string;
  name: string;
  color: string | null;
};

/** One assembly this entry covered, with the pieces reported against it. */
export type TimesheetAssemblyDto = {
  assemblyId: string;
  name: string;
  quantityDone: number;
};

export type TimesheetDto = {
  id: string;
  workDate: string;
  durationMinutes: number;
  notes: string | null;
  personId: string;
  userId: string;
  projectId: string;
  activityId: string | null;
  person: TimesheetPersonDto;
  project: TimesheetProjectDto;
  activity: TimesheetActivityDto | null;
  /** Empty when the entry's activity does not track assemblies. */
  assemblies: TimesheetAssemblyDto[];
  createdAt: string;
  updatedAt: string;
};

/** Per-activity total inside one person-day group. */
export type TimesheetDayGroupActivityDto = {
  activityId: string | null;
  activityName: string;
  activityColor: string | null;
  minutes: number;
};

/** Everything one person logged on one day — the row shape of the Pontaje list. */
export type TimesheetDayGroupDto = {
  /** `${personId}:${yyyy-mm-dd}`, stable across refetches. */
  id: string;
  workDate: string;
  person: TimesheetPersonDto;
  entryCount: number;
  totalMinutes: number;
  /** The day's entries, oldest first. */
  entries: TimesheetDto[];
  /** Longest first. */
  activityTotals: TimesheetDayGroupActivityDto[];
};

/** What was logged on one day, over everyone — the year view of the calendar. */
export type TimesheetDailyTotalDto = {
  /** `YYYY-MM-DD`. */
  date: string;
  /** People who logged time that day. */
  people: number;
  minutes: number;
};

export type TimesheetDailyTotalsResponse = {
  days: TimesheetDailyTotalDto[];
};

/**
 * One person's day for the calendar: totals only, no entries — a month of
 * entries with their projects is too heavy to draw a grid from.
 */
export type TimesheetCalendarDayDto = {
  person: { id: string; firstName: string; lastName: string };
  /** `YYYY-MM-DD`. */
  workDate: string;
  totalMinutes: number;
  entryCount: number;
  /** Colour of the activity with the most minutes that day; null when it has none. */
  activityColor: string | null;
};

export type TimesheetCalendarDaysResponse = {
  days: TimesheetCalendarDayDto[];
};

export const TIMESHEET_GROUP_SORT_BY_VALUES = [
  'date',
  'person',
  'entries',
  'duration',
] as const;

export type TimesheetGroupSortBy = (typeof TIMESHEET_GROUP_SORT_BY_VALUES)[number];

export type TimesheetSummaryPeriod = 'today' | 'yesterday' | 'week' | 'month' | 'all' | 'custom';

/** @deprecated Use TimesheetSummaryPeriod — kept as alias for project-summary responses */
export type ProjectSummaryPeriod = TimesheetSummaryPeriod;

/**
 * Where an assembly-tracked activity stands on the project's list. Counted
 * over every timesheet, not just the summary's period: the hours beside it
 * answer "what was worked this week", this answers "how far along is it".
 */
export type ProjectSummaryAssemblyProgress = {
  piecesDone: number;
  /** Pieces the assembly list holds. Zero when nothing has been imported yet. */
  piecesTotal: number;
  /** Kilograms closed — pieces done times weight per piece; lines without a weight add nothing. */
  weightDoneKg: number;
  /** Kilograms the list holds, over the lines that carry a weight. Zero when none does. */
  weightTotalKg: number;
  /** Lines on the list with no weight per piece, so the tonnes above are partial. */
  assembliesWithoutWeight: number;
  /**
   * The slice of the two "done" figures above that was ticked by hand rather
   * than pontaged — outsourced marks, or work finished before the project
   * reached the app. Included in the totals, and kept apart so the bar can
   * colour it differently and productivity can leave it out.
   */
  piecesManual: number;
  weightManualKg: number;
};

export type ProjectSummaryActivityRow = {
  activityId: string | null;
  activityName: string;
  activityColor: string | null;
  minutes: number;
  /** Null for activities that are not tracked assembly by assembly. */
  assemblyProgress: ProjectSummaryAssemblyProgress | null;
};

export type ProjectSummaryProjectRow = {
  id: string;
  name: string;
  denumireLucrare: string | null;
  finisaj: string | null;
  code: string;
  color: string | null;
  status: ProjectStatus;
  /** Hours outside any job; the panou shows the row as "Lucru fără proiect". */
  isInternal: boolean;
  company: { id: string; name: string };
  /**
   * Progress on the assembly list, 0–100 (see projectProgressPercent) — the
   * figure the pinned card shows. Null without a list or a tracked activity.
   */
  progressPercent: number | null;
  totalMinutes: number;
  activities: ProjectSummaryActivityRow[];
};

export type ProjectSummaryResponse = {
  period: TimesheetSummaryPeriod;
  projects: ProjectSummaryProjectRow[];
};

export type PinnedProjectSummaryRow = {
  id: string;
  name: string;
  denumireLucrare: string | null;
  finisaj: string | null;
  code: string;
  color: string | null;
  status: ProjectStatus;
  startDate: string | null;
  dueDate: string | null;
  indexPanou: number | null;
  panouColumn: number | null;
  readyForExecution: boolean;
  /** Offered under "Pe șantier" in the mobile app. */
  isOnSite: boolean;
  company: { id: string; name: string };
  visibleForRoles: ProjectVisibleRoleDto[];
  /** Lines on the project's assembly list; 0 when none was imported. */
  assemblyCount: number;
  /** Progress on the assembly list, 0–100 (see projectProgressPercent). Null without a list. */
  progressPercent: number | null;
  /** Parts per ton typed in on the project — the card's complexity class. */
  piecesPerTon: number | null;
  /** Project weight in kilograms; null until filled in. */
  weight: number | null;
  /** Linear meters of weld; null until measured. */
  weldLengthMeters: number | null;
  /** Estimated work hours; null until filled in. */
  estimatedHours: number | null;
  totalMinutes: number;
  activities: ProjectSummaryActivityRow[];
};

/**
 * One project over its whole history, shaped exactly like a pinned card's row,
 * so a project that is not pinned can be shown as the same card.
 */
export type ProjectBreakdownResponse = PinnedProjectSummaryRow;

export type PinnedProjectsSummaryResponse = {
  projects: PinnedProjectSummaryRow[];
};

export type PersonSummaryActivityRow = {
  projectId: string;
  projectName: string;
  projectCode: string;
  projectDenumireLucrare: string | null;
  companyName: string;
  projectColor: string | null;
  projectStatus: ProjectStatus;
  activityId: string | null;
  activityName: string;
  activityColor: string | null;
  minutes: number;
  /** Notes typed on the timesheets behind this total; empty when there are none. */
  notes: string[];
  /** Marks closed behind this total, summed per mark; empty when there are none. */
  assemblies: TimesheetAssemblyDto[];
};

export type PersonSummaryPersonRow = {
  id: string;
  firstName: string;
  lastName: string;
  group: PersonAccountGroup;
  totalMinutes: number;
  activities: PersonSummaryActivityRow[];
};

export type PersonSummaryResponse = {
  period: TimesheetSummaryPeriod;
  persons: PersonSummaryPersonRow[];
};

/**
 * 'external' = linked account has "Vede doar proiecte alocate specific"
 * (User.restrictedProjects). Everyone else is 'employee', including persons
 * with no account at all.
 */
export type PersonAccountGroup = 'employee' | 'external';

export type NotLoggedPersonRow = {
  id: string;
  firstName: string;
  lastName: string;
  employeeRoleName: string | null;
  group: PersonAccountGroup;
  /**
   * Days in the period with neither a pontaj nor approved leave, as
   * `YYYY-MM-DD`. Empty for the whole-history view, which only lists people
   * who never logged at all.
   */
  missingDays: string[];
};

export type NotLoggedResponse = {
  period: TimesheetSummaryPeriod;
  persons: NotLoggedPersonRow[];
};

/** Every count except the project one is scoped to the requested period. */
export type DashboardMetricsResponse = {
  period: TimesheetSummaryPeriod;
  /** Live project status — not period-scoped. */
  inProgressProjectCount: number;
  totalMinutes: number;
  /** Persons with logged time in the period; their hours are `totalMinutes`. */
  distinctPersonCount: number;
  /** Distinct persons with an approved leave request overlapping the period. */
  onLeaveCount: number;
  /**
   * Persons with no logged time in the period, excluding admin accounts and
   * anyone on approved leave.
   */
  notLoggedPersonCount: number;
};

export type TimesheetSummaryParams = {
  period?: TimesheetSummaryPeriod;
  from?: string;
  to?: string;
};

export const TIMESHEET_LIST_SORT_BY_VALUES = [
  'person',
  'project',
  'activity',
  'date',
] as const;

export type TimesheetListSortBy = (typeof TIMESHEET_LIST_SORT_BY_VALUES)[number];
