import { Injectable, NotFoundException } from '@nestjs/common';
import type { McpCallLogDto, McpConnectionDto, McpSetupDto } from '@fabxpert/shared/dto/mcp.dto';
import type { PaginatedResponse } from '@fabxpert/shared/dto/pagination.dto';
import { formatPersonName } from '@fabxpert/shared/personName';
import type { PaginationParams } from '../common/pagination/parse-pagination.util';
import { notDeleted } from '../common/prisma/soft-delete.util';
import { PrismaService } from '../prisma/prisma.service';
import { requireMcpConfig } from './mcp.config';
import { OauthService } from './oauth/oauth.service';

const PERSON_NAME = { person: { select: { firstName: true, lastName: true } } } as const;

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

  async listCalls({ page, pageSize }: PaginationParams): Promise<PaginatedResponse<McpCallLogDto>> {
    requireMcpConfig();
    const [rows, total] = await Promise.all([
      this.prisma.mcpCallLog.findMany({
        where: notDeleted(),
        // The id breaks ties, so a page boundary never repeats or skips a row.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          createdAt: true,
          tool: true,
          arguments: true,
          outcome: true,
          rowCount: true,
          durationMs: true,
          user: { select: PERSON_NAME },
        },
      }),
      this.prisma.mcpCallLog.count({ where: notDeleted() }),
    ]);

    return {
      data: rows.map((row) => ({
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        personName: formatPersonName(row.user.person),
        tool: row.tool,
        arguments: JSON.stringify(row.arguments),
        outcome: row.outcome,
        rowCount: row.rowCount,
        durationMs: row.durationMs,
      })),
      meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    };
  }
}
