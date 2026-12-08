import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  McpCallSessionDto,
  McpCallLogDto,
  McpConnectionDto,
  McpSetupDto,
} from '@fabxpert/shared/dto/mcp.dto';
import type { PaginatedResponse } from '@fabxpert/shared/dto/pagination.dto';
import { formatPersonName } from '@fabxpert/shared/personName';
import type { PaginationParams } from '../common/pagination/parse-pagination.util';
import { notDeleted } from '../common/prisma/soft-delete.util';
import { PrismaService } from '../prisma/prisma.service';
import { requireMcpConfig } from './mcp.config';
import { OauthService } from './oauth/oauth.service';

const PERSON_NAME = { person: { select: { firstName: true, lastName: true } } } as const;

const CALL_SELECT = {
  id: true,
  createdAt: true,
  tool: true,
  arguments: true,
  outcome: true,
  rowCount: true,
  durationMs: true,
  user: { select: PERSON_NAME },
} satisfies Prisma.McpCallLogSelect;

function toCallDto(
  row: Prisma.McpCallLogGetPayload<{ select: typeof CALL_SELECT }>,
): McpCallLogDto {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    personName: formatPersonName(row.user.person),
    tool: row.tool,
    arguments: JSON.stringify(row.arguments),
    outcome: row.outcome,
    rowCount: row.rowCount,
    durationMs: row.durationMs,
  };
}

/**
 * The call log is read as sessions: calls one person made in a row. Someone
 * else's call ends a session, and so does a pause longer than this.
 */
const CALL_SESSION_MAX_PAUSE_MINUTES = 30;

/** `from` and `to` are instants (ISO 8601), both included. */
export type McpCallFilter = { userId?: string; from?: string; to?: string };

function parseInstant(value: string, name: string): Date {
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) {
    throw new BadRequestException(`${name} must be a date and time in ISO 8601 format`);
  }
  return instant;
}

/** What the admin screen shows about the Claude connections. */
@Injectable()
export class McpAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly oauth: OauthService,
  ) {}

  /** What an admin pastes into Claude when adding the connector. */
  getSetup(): McpSetupDto {
    const config = requireMcpConfig();
    return { connectorUrl: config.resource, clientId: config.clientId };
  }

  /** Connections that still work, newest first. */
  async listConnections(): Promise<McpConnectionDto[]> {
    requireMcpConfig();
    const grants = await this.prisma.oauthGrant.findMany({
      where: { revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        clientId: true,
        createdAt: true,
        lastUsedAt: true,
        user: { select: PERSON_NAME },
      },
    });
    return grants.map((grant) => ({
      id: grant.id,
      personName: formatPersonName(grant.user.person),
      clientId: grant.clientId,
      createdAt: grant.createdAt.toISOString(),
      lastUsedAt: grant.lastUsedAt?.toISOString() ?? null,
    }));
  }

  async revokeConnection(id: string): Promise<void> {
    requireMcpConfig();
    const grant = await this.prisma.oauthGrant.findUnique({ where: { id }, select: { id: true } });
    if (!grant) {
      throw new NotFoundException('Connection not found');
    }
    await this.oauth.revokeGrant(grant.id);
  }

  /** Takes a call off the admin screen. The row stays, with who hid it and when. */
  async deleteCall(id: string, actorId: string): Promise<void> {
    requireMcpConfig();
    const hidden = await this.prisma.mcpCallLog.updateMany({
      where: { id, ...notDeleted() },
      data: { deletedAt: new Date(), deletedById: actorId },
    });
    if (hidden.count !== 1) {
      throw new NotFoundException('Call not found');
    }
  }

  /**
   * The call log as it is first shown: one line per session, carrying only the
   * session's latest call, newest first. The rest is read with `listCalls`.
   */
  async listCallSessions({
    page,
    pageSize,
  }: PaginationParams): Promise<PaginatedResponse<McpCallSessionDto>> {
    requireMcpConfig();
    // A call opens a session unless the call right before it, in the whole log,
    // is the same person's and recent enough; a running count of those openings
    // then numbers the sessions.
    const sessions = Prisma.sql`
      WITH marked AS (
        SELECT
          l.id,
          l."userId",
          l."createdAt",
          CASE
            WHEN LAG(l."userId") OVER calls = l."userId"
              AND l."createdAt" - LAG(l."createdAt") OVER calls
                <= make_interval(mins => ${CALL_SESSION_MAX_PAUSE_MINUTES}::int)
            THEN 0
            ELSE 1
          END AS opens
        FROM mcp_call_logs l
        WHERE l."deletedAt" IS NULL
        WINDOW calls AS (ORDER BY l."createdAt", l.id)
      ),
      numbered AS (
        SELECT marked.*, SUM(opens) OVER (ORDER BY "createdAt", id) AS session
        FROM marked
      )
      SELECT
        "userId",
        COUNT(*)::int AS "callCount",
        MIN("createdAt") AS "startedAt",
        MAX("createdAt") AS "endedAt",
        (ARRAY_AGG(id ORDER BY "createdAt" DESC, id DESC))[1] AS "lastCallId"
      FROM numbered
      GROUP BY session, "userId"
    `;

    const rows = await this.prisma.$queryRaw<
      { userId: string; callCount: number; startedAt: Date; endedAt: Date; lastCallId: string }[]
    >(Prisma.sql`
      SELECT * FROM (${sessions}) found
      ORDER BY "endedAt" DESC, "lastCallId" DESC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    `);
    const [{ total }] = await this.prisma.$queryRaw<{ total: number }[]>(Prisma.sql`
      SELECT COUNT(*)::int AS total FROM (${sessions}) found
    `);
    const lastCalls = await this.prisma.mcpCallLog.findMany({
      where: { id: { in: rows.map((row) => row.lastCallId) } },
      select: CALL_SELECT,
    });
    const callById = new Map(lastCalls.map((call) => [call.id, toCallDto(call)]));

    return {
      data: rows.flatMap((row) => {
        // Missing only if the call vanished between the two queries.
        const lastCall = callById.get(row.lastCallId);
        return lastCall
          ? [
              {
                userId: row.userId,
                startedAt: row.startedAt.toISOString(),
                endedAt: row.endedAt.toISOString(),
                callCount: row.callCount,
                lastCall,
              },
            ]
          : [];
      }),
      meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    };
  }

  /** The calls themselves; `filter` narrows them to one session of the log. */
  async listCalls(
    { page, pageSize }: PaginationParams,
    filter: McpCallFilter = {},
  ): Promise<PaginatedResponse<McpCallLogDto>> {
    requireMcpConfig();
    const where: Prisma.McpCallLogWhereInput = {
      ...notDeleted(),
      ...(filter.userId ? { userId: filter.userId } : {}),
      ...(filter.from || filter.to
        ? {
            createdAt: {
              ...(filter.from ? { gte: parseInstant(filter.from, 'from') } : {}),
              ...(filter.to ? { lte: parseInstant(filter.to, 'to') } : {}),
            },
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.mcpCallLog.findMany({
        where,
        // The id breaks ties, so a page boundary never repeats or skips a row.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: CALL_SELECT,
      }),
      this.prisma.mcpCallLog.count({ where }),
    ]);

    return {
      data: rows.map(toCallDto),
      meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    };
  }
}
