import { Controller, Get } from '@nestjs/common';
import { Public } from '../../auth/decorators/public.decorator';
import { MCP_SCOPE, requireMcpConfig } from '../mcp.config';

/** The two documents a client reads to learn how to sign in. */
@Controller('.well-known')
@Public()
export class OauthMetadataController {
  // Clients try the path-suffixed form first, then the bare one.
  @Get(['oauth-protected-resource/mcp', 'oauth-protected-resource'])
  protectedResource() {
    const config = requireMcpConfig();
    return {
      resource: config.resource,
      authorization_servers: [config.publicBaseUrl],
      scopes_supported: [MCP_SCOPE],
      bearer_methods_supported: ['header'],
      resource_name: 'FabXpert',
    };
  }

  @Get('oauth-authorization-server')
  authorizationServer() {
    const config = requireMcpConfig();
    return {
      issuer: config.publicBaseUrl,
      authorization_endpoint: config.authorizeUrl,
      token_endpoint: `${config.publicBaseUrl}/oauth/token`,
      revocation_endpoint: `${config.publicBaseUrl}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      // Clients refuse to continue when this is missing.
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [MCP_SCOPE, 'offline_access'],
    };
  }
}
