import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { requireMcpConfig } from './mcp.config';
import { OauthService, type McpPrincipal } from './oauth/oauth.service';

export type McpRequest = Request & { mcpPrincipal: McpPrincipal };

/** Bearer-token check for the MCP endpoint; the cookie session plays no part here. */
@Injectable()
export class McpAuthGuard implements CanActivate {
  constructor(private readonly oauth: OauthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const config = requireMcpConfig();
    const http = context.switchToHttp();
    const req = http.getRequest<McpRequest>();
    const res = http.getResponse<Response>();

    const header = req.headers.authorization ?? '';
    const token = /^Bearer (.+)$/i.exec(header)?.[1]?.trim();
    const principal = token ? await this.oauth.authenticateAccessToken(token) : null;

    if (!principal) {
      // This header is how the client discovers where to start the OAuth flow.
      res.setHeader(
        'WWW-Authenticate',
        `Bearer resource_metadata="${config.publicBaseUrl}/.well-known/oauth-protected-resource/mcp"`,
      );
      throw new UnauthorizedException();
    }

    req.mcpPrincipal = principal;
    return true;
  }
}
