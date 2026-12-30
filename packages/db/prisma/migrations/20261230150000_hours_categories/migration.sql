-- Hours counted apart from ordinary work become a list the admin keeps,
-- in place of the fixed kinds on the activity.
CREATE TABLE "hours_categories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "fillsDailyNorm" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "hours_categories_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hours_categories_name_key" ON "hours_categories"("name");

-- The two every installation starts with. The driver fills the norm first.
INSERT INTO "hours_categories" ("id", "name", "fillsDailyNorm", "sortOrder", "createdAt", "updatedAt") VALUES
  (gen_random_uuid(), 'Tranzit șofer', true, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'Tranzit pasager', true, 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

ALTER TABLE "activities" ADD COLUMN "hoursCategoryId" TEXT;

-- Activities keep what they were, whatever they have been renamed to.
UPDATE "activities"
SET "hoursCategoryId" = (SELECT "id" FROM "hours_categories" WHERE "name" = 'Tranzit șofer')
WHERE "hoursKind" = 'TRANSIT_DRIVER';

UPDATE "activities"
SET "hoursCategoryId" = (SELECT "id" FROM "hours_categories" WHERE "name" = 'Tranzit pasager')
WHERE "hoursKind" = 'TRANSIT_PASSENGER';

ALTER TABLE "activities" DROP COLUMN "hoursKind";

DROP TYPE "ActivityHoursKind";

CREATE INDEX "activities_hoursCategoryId_idx" ON "activities"("hoursCategoryId");

ALTER TABLE "activities" ADD CONSTRAINT "activities_hoursCategoryId_fkey" FOREIGN KEY ("hoursCategoryId") REFERENCES "hours_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
