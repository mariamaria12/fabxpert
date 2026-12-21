import { z } from 'zod';

const optionalString = z.string().optional();

const optionalTrimmedString = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === '' ? undefined : value));

const optionalEmail = z
  .union([z.string().email(), z.literal('')])
  .optional()
  .transform((value) => (value === '' ? undefined : value));

/** On edit an emptied field must reach the server as null, or the old value stays. */
const clearableTrimmedString = z
  .union([z.null(), z.string().trim()])
  .transform((value) => (value === '' ? null : value))
  .optional();

const clearableEmail = z
  .union([z.null(), z.literal(''), z.string().email()])
  .transform((value) => (value === '' ? null : value))
  .optional();

const hexColorSchema = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a hex value in the form #RRGGBB');

export const createCompanySchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  taxCode: optionalTrimmedString,
  tradeRegistryNumber: optionalString,
  registeredAddress: optionalString,
  phone: optionalString,
  deliveryAddress: optionalString,
  legalRepresentative: optionalString,
  email: optionalEmail,
  contactPerson: optionalString,
  contactPersonPhone: optionalString,
  color: hexColorSchema.optional(),
});

export const updateCompanySchema = createCompanySchema
  .extend({
    taxCode: clearableTrimmedString,
    email: clearableEmail,
    color: z.union([hexColorSchema, z.null()]).optional(),
  })
  .partial()
  .refine(
  (data) => data.name === undefined || data.name.trim().length > 0,
  { message: 'Name cannot be empty', path: ['name'] },
);

export type CreateCompanyInput = z.infer<typeof createCompanySchema>;
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;

/** API-facing Company shape — deletedAt is an internal implementation detail. */
export type CompanyDto = {
  id: string;
  name: string;
  taxCode: string | null;
  tradeRegistryNumber: string | null;
  registeredAddress: string | null;
  phone: string | null;
  deliveryAddress: string | null;
  legalRepresentative: string | null;
  email: string | null;
  contactPerson: string | null;
  contactPersonPhone: string | null;
  color: string | null;
  createdAt: string;
  updatedAt: string;
};

export const COMPANY_LIST_SORT_BY_VALUES = ['name', 'createdAt'] as const;

export type CompanyListSortBy = (typeof COMPANY_LIST_SORT_BY_VALUES)[number];

const importEmail = z
  .union([z.string().email(), z.literal('')])
  .optional()
  .transform((value) => (value === '' ? undefined : value));

export const importCompanyRowSchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  taxCode: optionalTrimmedString,
  tradeRegistryNumber: optionalTrimmedString,
  registeredAddress: optionalTrimmedString,
  phone: optionalTrimmedString,
  deliveryAddress: optionalTrimmedString,
  legalRepresentative: optionalTrimmedString,
  email: importEmail,
  contactPerson: optionalTrimmedString,
  contactPersonPhone: optionalTrimmedString,
});

export const importCompaniesSchema = z.object({
  tsv: z.string().trim().min(1, 'Import text is required'),
});

export type ImportCompanyRow = z.infer<typeof importCompanyRowSchema>;
export type ImportCompaniesInput = z.infer<typeof importCompaniesSchema>;

export type CompanyImportRejectedRow = {
  row: number;
  name: string | null;
  reason: string;
};

export type CompanyImportResult = {
  created: number;
  updated: number;
  rejected: CompanyImportRejectedRow[];
};
