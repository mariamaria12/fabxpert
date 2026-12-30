import { z } from 'zod';

export const PROJECT_STATUS_VALUES = [
  'IN_PREGATIRE',
  'IN_PRODUCTIE',
  'FINALIZAT',
  'SUSPENDAT',
] as const;

export type ProjectStatus = (typeof PROJECT_STATUS_VALUES)[number];

export type ProjectStatusGroup = 'in_progress' | 'completed';

export const PROJECT_LIST_SORT_BY_VALUES = [
  /**
   * Default list order: IN_PRODUCTIE first, FINALIZAT last. Finished projects
   * by when they were finished, newest first; the rest by start date.
   */
  'statusPriority',
  'name',
  'denumireLucrare',
  'finisaj',
  'weight',
  'estimatedHours',
  'piecesPerTon',
  'weldLengthMeters',
  'code',
  'company',
  'startDate',
  'dueDate',
  'updatedAt',
  /** When the project was finished; unfinished ones have none and go last. */
  'completedAt',
] as const;

export type ProjectListSortBy = (typeof PROJECT_LIST_SORT_BY_VALUES)[number];

export const SORT_ORDER_VALUES = ['asc', 'desc'] as const;

export type SortOrder = (typeof SORT_ORDER_VALUES)[number];

const projectStatusSchema = z.enum(PROJECT_STATUS_VALUES);

const companyIdSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    'Invalid UUID format',
  );

const roleIdSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    'Invalid UUID format',
  );

const hexColorSchema = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a hex value in the form #RRGGBB');

const visibleForRoleIdsSchema = z.array(roleIdSchema);

/** Free text; empty is stored as null so "not filled in" stays a single state. */
const denumireLucrareSchema = z
  .union([z.string().trim(), z.null()])
  .transform((value) => (value ? value : null));

/** Free text; empty is stored as null so "no notes" stays a single state. */
const notesSchema = z
  .union([z.string().trim(), z.null()])
  .transform((value) => (value ? value : null));

const finisajSchema = z
  .union([z.string().trim().max(100, 'Finisaj must be at most 100 characters'), z.null()])
  .transform((value) => (value ? value : null));

/** Weight in kilograms; empty is stored as null so "not filled in" stays a single state. */
const weightSchema = z.union([
  z
    .number()
    .finite('Weight must be a number')
    .nonnegative('Weight cannot be negative')
    .max(1_000_000, 'Weight must be at most 1000000 kg'),
  z.null(),
]);

/** Estimated work hours; empty is stored as null so "not filled in" stays a single state. */
const estimatedHoursSchema = z.union([
  z
    .number()
    .finite('Estimated hours must be a number')
    .nonnegative('Estimated hours cannot be negative')
    .max(1_000_000, 'Estimated hours must be at most 1000000'),
  z.null(),
]);

/** Parts per ton — the complexity class; empty is stored as null so "not filled in" stays a single state. */
const piecesPerTonSchema = z.union([
  z
    .number()
    .finite('Pieces per ton must be a number')
    .nonnegative('Pieces per ton cannot be negative')
    .max(1_000_000, 'Pieces per ton must be at most 1000000'),
  z.null(),
]);

/** Linear meters of weld; empty is stored as null so "not measured" stays a single state. */
const weldLengthMetersSchema = z.union([
  z
    .number()
    .finite('Weld length must be a number')
    .nonnegative('Weld length cannot be negative')
    .max(1_000_000, 'Weld length must be at most 1000000 m'),
  z.null(),
]);

/** 409 prefix when a deleted project holds the code; the project's name follows. */
export const DELETED_PROJECT_CODE_MESSAGE = 'A deleted project holds this code: ';

export const createProjectSchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  denumireLucrare: denumireLucrareSchema.optional(),
  finisaj: finisajSchema.optional(),
  weight: weightSchema.optional(),
  estimatedHours: estimatedHoursSchema.optional(),
  piecesPerTon: piecesPerTonSchema.optional(),
  weldLengthMeters: weldLengthMetersSchema.optional(),
  notes: notesSchema.optional(),
  code: z.string().trim().min(1, 'Code is required'),
  companyId: companyIdSchema,
  status: projectStatusSchema.optional(),
  startDate: z.coerce.date().optional(),
  dueDate: z.coerce.date().optional(),
  readyForExecution: z.boolean().optional(),
  isPinned: z.boolean().optional(),
  /** Work outside any job is logged here; see ProjectDto.isInternal. */
  isInternal: z.boolean().optional(),
  /** Offered under "Pe șantier" in the mobile app; see ProjectDto.isOnSite. */
  isOnSite: z.boolean().optional(),
  color: hexColorSchema.optional(),
  /** Omitted or [] = visible to all employees. */
  visibleForRoleIds: visibleForRoleIdsSchema.optional(),
});

/**
 * Activities with `tracksAssemblies` that do not track them on this project.
 * Replaces the whole set; [] = every such activity tracks assemblies.
 */
const untrackedActivityIdsSchema = z.array(
  z
    .string()
    .regex(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      'Invalid UUID format',
    ),
);

export const updateProjectSchema = createProjectSchema
  .extend({
    color: z.union([hexColorSchema, z.null()]).optional(),
    // Null clears the date. It must come first: coerced, null would read as 1970.
    startDate: z.union([z.null(), z.coerce.date()]).optional(),
    dueDate: z.union([z.null(), z.coerce.date()]).optional(),
    untrackedActivityIds: untrackedActivityIdsSchema.optional(),
  })
  .partial()
  .refine(
  (data) => data.name === undefined || data.name.trim().length > 0,
  { message: 'Name cannot be empty', path: ['name'] },
).refine(
  (data) => data.code === undefined || data.code.trim().length > 0,
  { message: 'Code cannot be empty', path: ['code'] },
);

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export type ProjectCompanyDto = {
  id: string;
  name: string;
};

export type ProjectVisibleRoleDto = {
  id: string;
  name: string;
};

/** API-facing Project shape — deletedAt is an internal implementation detail. */
export type ProjectDto = {
  id: string;
  name: string;
  /** Work description parsed out of the project name; null until filled in. */
  denumireLucrare: string | null;
  /** Finish (e.g. ZINCARE, RAL9002); null until filled in. */
  finisaj: string | null;
  /**
   * Weight in kilograms. Filled in by hand until the project has an assembly
   * list; from then on it is the list's total and every list change rewrites it.
   */
  weight: number | null;
  /** Estimated work hours; null until filled in. */
  estimatedHours: number | null;
  /**
   * Parts per ton, typed in by hand; its class is projectComplexityLevel.
   * Null until filled in.
   */
  piecesPerTon: number | null;
  /** Linear meters of weld, typed in by hand; null until someone measures them. */
  weldLengthMeters: number | null;
  /** Free-text admin notes; null when empty. */
  notes: string | null;
  code: string;
  status: ProjectStatus;
  startDate: string | null;
  dueDate: string | null;
  readyForExecution: boolean;
  /**
   * Holds the hours that belong to no job. Every worker can log on it, and it
   * stays out of the project list, the panou cards and the per-project reports.
   */
  isInternal: boolean;
  /**
   * Offered under "Pe șantier" in the mobile app. Set by hand, whatever the
   * status and `readyForExecution` say: a job can be in the workshop and on
   * site at once.
   */
  isOnSite: boolean;
  isPinned: boolean;
  indexPanou: number | null;
  panouColumn: number | null;
  color: string | null;
  companyId: string;
  company: ProjectCompanyDto;
  /** Empty = visible to all employees with readyForExecution. */
  visibleForRoles: ProjectVisibleRoleDto[];
  /** Lines on the project's assembly list; 0 when no list was imported yet. */
  assemblyCount: number;
  /** Lines on the list with no weight per piece — the computed weight leaves them out. */
  assembliesWithoutWeight: number;
  /** Progress on the assembly list, 0–100 (see projectProgressPercent). Null without a list. */
  progressPercent: number | null;
  /** Minutes logged on the project, all time, as the panou card counts them. */
  loggedMinutes: number;
  /**
   * Activities that track assemblies elsewhere but not on this project: logged
   * with hours only and left out of the progress. Empty on list rows.
   */
  untrackedActivityIds: string[];
  createdAt: string;
  updatedAt: string;
};

/** Reduced shape for employee project selection (mobile dropdown). */
export type ProjectOptionDto = {
  id: string;
  name: string;
  denumireLucrare: string | null;
  finisaj: string | null;
  /** Free-text admin notes; shown behind the info icon on the project card. */
  notes: string | null;
  code: string;
  color: string | null;
  /** Offered under "Fără proiect", or under "Pe șantier" when it is on site. */
  isInternal: boolean;
  /** Offered under "În hală". */
  readyForExecution: boolean;
  /** Offered under "Pe șantier". */
  isOnSite: boolean;
  company: {
    name: string;
  };
  /** Activities logged with hours only on this project — no assembly step. */
  untrackedActivityIds: string[];
};
