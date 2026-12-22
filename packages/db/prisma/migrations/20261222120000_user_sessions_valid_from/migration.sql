-- Login tokens issued before this moment are refused (set when a deleted account is revived).
ALTER TABLE "users" ADD COLUMN "sessionsValidFrom" TIMESTAMP(3);
