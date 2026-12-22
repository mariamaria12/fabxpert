import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { McpAdminController } from './mcp-admin.controller';
import { McpAdminService } from './mcp-admin.service';
import { McpAuthGuard } from './mcp-auth.guard';
import { McpDataService } from './mcp-data.service';
import { McpQueryService } from './mcp-query.service';
import { McpRateLimiter } from './mcp-rate-limiter.service';
import { McpToolsService } from './mcp-tools.service';
import { McpController } from './mcp.controller';
import { OauthAuthorizeController } from './oauth/oauth-authorize.controller';
import { OauthMetadataController } from './oauth/oauth-metadata.controller';
import { OauthTokenController } from './oauth/oauth-token.controller';
import { OauthService } from './oauth/oauth.service';

/** The read-only MCP server for Claude and the OAuth server that guards it. */
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [
    McpController,
    McpAdminController,
    OauthMetadataController,
    OauthTokenController,
    OauthAuthorizeController,
  ],
  providers: [
    OauthService,
    McpAuthGuard,
    McpToolsService,
    McpDataService,
    McpQueryService,
    McpRateLimiter,
    McpAdminService,
  ],
})
export class McpModule {}
