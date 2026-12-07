import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../../auth/decorators/public.decorator';
import { requireMcpConfig } from '../mcp.config';
import { OauthError } from './oauth-error';
import { OauthService, type TokenResponse } from './oauth.service';

const authorizationCodeGrantSchema = z.object({
  grant_type: z.literal('authorization_code'),
  code: z.string().min(1).max(500),
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
  client_id: z.string().min(1).max(200),
  redirect_uri: z.string().min(1).max(2000),
  resource: z.string().max(2000).optional(),
});

// Some clients leave client_id out when refreshing; the token itself is bound
// to its client, so it is only compared when sent.
const refreshTokenGrantSchema = z.object({
  grant_type: z.literal('refresh_token'),
  refresh_token: z.string().min(1).max(500),
  client_id: z.string().min(1).max(200).optional(),
});

const revokeSchema = z.object({ token: z.string().min(1).max(500) });

/** Where the client trades a code or a refresh token for tokens. */
@Controller('oauth')
@Public()
export class OauthTokenController {
  constructor(private readonly oauth: OauthService) {}

  @Post('token')
  @HttpCode(HttpStatus.OK)
  async token(@Body() body: unknown): Promise<TokenResponse> {
    // First, so a switched-off feature answers 404 whatever was sent.
    requireMcpConfig();
    const grantType = (body as { grant_type?: unknown } | null)?.grant_type;

    if (grantType === 'authorization_code') {
      const parsed = authorizationCodeGrantSchema.safeParse(body);
      if (!parsed.success) {
        throw new OauthError('invalid_request', 'Malformed token request');
      }
      return this.oauth.exchangeAuthorizationCode({
        code: parsed.data.code,
        codeVerifier: parsed.data.code_verifier,
        clientId: parsed.data.client_id,
        redirectUri: parsed.data.redirect_uri,
        resource: parsed.data.resource,
      });
    }

    if (grantType === 'refresh_token') {
      const parsed = refreshTokenGrantSchema.safeParse(body);
      if (!parsed.success) {
        throw new OauthError('invalid_request', 'Malformed token request');
      }
      return this.oauth.refresh({
        refreshToken: parsed.data.refresh_token,
        clientId: parsed.data.client_id,
      });
    }

    throw new OauthError('unsupported_grant_type', 'Unsupported grant type');
  }

  @Post('revoke')
  @HttpCode(HttpStatus.OK)
  async revoke(@Body() body: unknown): Promise<void> {
    requireMcpConfig();
    const parsed = revokeSchema.safeParse(body);
    if (parsed.success) {
      await this.oauth.revokeToken(parsed.data.token);
    }
  }
}
