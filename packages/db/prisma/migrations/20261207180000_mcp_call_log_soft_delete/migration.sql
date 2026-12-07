-- Lets an admin hide a row of the MCP call log. The row is kept: `deletedAt`
-- only takes it off the admin screen, and `deletedById` records who hid it.
-- Two nullable columns on an existing table; no data is changed.

-- AlterTable
ALTER TABLE "mcp_call_logs" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedById" TEXT;

-- AddForeignKey
ALTER TABLE "mcp_call_logs" ADD CONSTRAINT "mcp_call_logs_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
