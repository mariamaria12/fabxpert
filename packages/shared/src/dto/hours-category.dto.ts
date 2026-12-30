import { z } from 'zod';

export const createHoursCategorySchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  isActive: z.boolean().optional(),
  /** Its hours fill what work left open up to the day's norm. Off on a new category. */
  fillsDailyNorm: z.boolean().optional(),
});

export const updateHoursCategorySchema = createHoursCategorySchema.partial().refine(
  (data) => data.name === undefined || data.name.trim().length > 0,
  { message: 'Name cannot be empty', path: ['name'] },
);

/** Every category, in the order they should fill the norm. */
export const reorderHoursCategoriesSchema = z.object({
  ids: z.array(z.string().trim().min(1)).min(1),
});

export type CreateHoursCategoryInput = z.infer<typeof createHoursCategorySchema>;
export type UpdateHoursCategoryInput = z.infer<typeof updateHoursCategorySchema>;
export type ReorderHoursCategoriesInput = z.infer<typeof reorderHoursCategoriesSchema>;

/** Hours counted apart from ordinary work; an activity points at one. */
export type HoursCategoryDto = {
  id: string;
  name: string;
  isActive: boolean;
  /** Fills what work left open up to the norm, and never becomes overtime. */
  fillsDailyNorm: boolean;
  /** Place in the list; lower fills the norm first. */
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};
