-- Work outside any job is logged on a project marked internal.
ALTER TABLE "projects" ADD COLUMN "isInternal" BOOLEAN NOT NULL DEFAULT false;

-- Where the mobile app offers an activity: in the workshop, on site, without a project.
-- Existing activities stay workshop-only, so nothing changes until an admin sets them.
ALTER TABLE "activities" ADD COLUMN "showInWorkshop" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "activities" ADD COLUMN "showOnSite" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "activities" ADD COLUMN "showWithoutProject" BOOLEAN NOT NULL DEFAULT false;
