import { Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import type {
  McpCallSessionDto,
  McpCallLogDto,
  McpConnectionDto,
  McpSetupDto,
} from '@fabxpert/shared/dto/mcp.dto';
import type { PaginatedResponse } from '@fabxpert/shared/dto/pagination.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/jwt.strategy';
import { parsePagination } from '../common/pagination/parse-pagination.util';
import { McpAdminService } from './mcp-admin.service';

/** Behind the admin screen: who is connected to Claude and what was asked. */
@Controller('mcp-admin')
@Roles('ADMIN')
export class McpAdminController {
  constructor(private readonly admin: McpAdminService) {}

  @Get('setup')
  getSetup(): McpSetupDto {
    return this.admin.getSetup();
  }

  @Get('connections')
  listConnections(): Promise<McpConnectionDto[]> {
    return this.admin.listConnections();
  }

  @Post('connections/:id/revoke')
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeConnection(@Param('id') id: string): Promise<void> {
    return this.admin.revokeConnection(id);
  }

  @Get('calls')
  listCalls(
    @Query() query: Record<string, string | undefined>,
  ): Promise<PaginatedResponse<McpCallLogDto>> {
    return this.admin.listCalls(parsePagination(query), {
      userId: query.userId || undefined,
      from: query.from || undefined,
      to: query.to || undefined,
    });
  }

  @Get('call-sessions')
  listCallSessions(
    @Query() query: Record<string, string | undefined>,
  ): Promise<PaginatedResponse<McpCallSessionDto>> {
    return this.admin.listCallSessions(parsePagination(query));
  }

  @Delete('calls/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteCall(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.admin.deleteCall(id, user.id);
  }
}
