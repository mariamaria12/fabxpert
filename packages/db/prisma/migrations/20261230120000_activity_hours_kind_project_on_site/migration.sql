-- How an activity's hours are counted for the day: work, or the road to a site
-- as a passenger or as the driver.
CREATE TYPE "ActivityHoursKind" AS ENUM ('WORK', 'TRANSIT_PASSENGER', 'TRANSIT_DRIVER');

ALTER TABLE "activities" ADD COLUMN "hoursKind" "ActivityHoursKind" NOT NULL DEFAULT 'WORK';

-- Projects the mobile app offers under "Pe șantier"; set by hand, so none to start with.
ALTER TABLE "projects" ADD COLUMN "isOnSite" BOOLEAN NOT NULL DEFAULT false;

-- The site activities every installation starts with. An activity that already
-- carries one of these names is left exactly as the admin set it up.
INSERT INTO "activities" (
  "id", "name", "color", "isActive", "tracksAssemblies",
  "showInWorkshop", "showOnSite", "showWithoutProject", "hoursKind",
  "createdAt", "updatedAt"
) VALUES
  (gen_random_uuid(), 'Șantier', '#4F6D7A', true, false, false, true, false, 'WORK', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'Șofer în tranzit', '#D17A22', true, false, false, true, false, 'TRANSIT_DRIVER', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'Pasager în tranzit', '#3A9188', true, false, false, true, false, 'TRANSIT_PASSENGER', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;
