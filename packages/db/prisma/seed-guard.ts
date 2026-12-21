/** Known production Supabase project refs / host patterns — never seed these. */
const BLOCKED_DATABASE_URL_PATTERNS = [
  'icniqqtjchvfcixqkgku', // fabxpert-prod (see apps/api/DEPLOY.md)
  'fabxpert-prod',
  'fabxpert_prod',
  '/prod.',
  'schema=fabxpert_prod',
] as const;

/**
 * Stops a seed script before it writes demo or load-test rows into production.
 * Runs before anything else in every seed but the production one.
 */
export function assertNotProductionDatabase(label: string): void {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error(`[${label}] DATABASE_URL is not set. Refusing to run against an unknown database.`);
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(`[${label}] Refusing to run while NODE_ENV=production.`);
  }

  const lowerUrl = databaseUrl.toLowerCase();
  for (const pattern of BLOCKED_DATABASE_URL_PATTERNS) {
    if (lowerUrl.includes(pattern)) {
      throw new Error(
        `[${label}] Refusing to run: DATABASE_URL matches blocked production pattern "${pattern}".`,
      );
    }
  }
}
