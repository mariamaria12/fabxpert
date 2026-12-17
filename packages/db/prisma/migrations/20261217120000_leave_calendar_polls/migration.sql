-- CreateEnum
CREATE TYPE "PollKind" AS ENUM ('CHOICE', 'LEAVE_CALENDAR');

-- AlterTable
ALTER TABLE "leave_requests" ADD COLUMN     "pollId" TEXT;

-- AlterTable
ALTER TABLE "polls" ADD COLUMN     "calendarEndsOn" TIMESTAMP(3),
ADD COLUMN     "calendarStartsOn" TIMESTAMP(3),
ADD COLUMN     "kind" "PollKind" NOT NULL DEFAULT 'CHOICE',
ADD COLUMN     "showLeaveBalance" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "showPublicHolidays" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE INDEX "leave_requests_pollId_personId_idx" ON "leave_requests"("pollId", "personId");

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "polls"("id") ON DELETE SET NULL ON UPDATE CASCADE;

