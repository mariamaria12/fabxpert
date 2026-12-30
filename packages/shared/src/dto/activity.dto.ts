import { z } from 'zod';
import { ACTIVITY_HOURS_KINDS, type ActivityHoursKind } from '../activityHoursKind';

const hexColorSchema = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a hex value in the form #RRGGBB');

export const createActivitySchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  isActive: z.boolean().optional(),
  color: hexColorSchema.optional(),
  tracksAssemblies: z.boolean().optional(),
  /** Where the mobile app offers it; see WorkPlace. New activities start in the workshop only. */
  showInWorkshop: z.boolean().optional(),
  showOnSite: z.boolean().optional(),
  showWithoutProject: z.boolean().optional(),
  /** Work or transit; see ActivityHoursKind. New activities are work. */
  hoursKind: z.enum(ACTIVITY_HOURS_KINDS).optional(),
});

export const updateActivitySchema = createActivitySchema
  .extend({
    /** Null removes the colour ("fără culoare"). */
    color: z.union([z.null(), hexColorSchema]).optional(),
  })
  .partial()
  .refine(
  (data) => data.name === undefined || data.name.trim().length > 0,
  { message: 'Name cannot be empty', path: ['name'] },
);

export type CreateActivityInput = z.infer<typeof createActivitySchema>;
export type UpdateActivityInput = z.infer<typeof updateActivitySchema>;

/** API-facing Activity shape — deletedAt is an internal implementation detail. */
export type ActivityDto = {
  id: string;
  name: string;
  color: string | null;
  isActive: boolean;
  /** Logging this activity asks which assemblies were worked on. */
  tracksAssemblies: boolean;
  /** Offered in the mobile app when the worker is in the workshop. */
  showInWorkshop: boolean;
  /** Offered when the worker is on site. */
  showOnSite: boolean;
  /** Offered for work that belongs to no project. */
  showWithoutProject: boolean;
  /** How its hours are counted for the day: work, or the road to a site. */
  hoursKind: ActivityHoursKind;
  createdAt: string;
  updatedAt: string;
};
