import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { OauthAuthorizationRequest } from '@fabxpert/shared/dto/mcp.dto';
import { AuthPrincipalService } from '../../auth/auth-principal.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ACCESS_TOKEN_TTL_MS,
  AUTHORIZATION_CODE_TTL_MS,
  MCP_SCOPE,
  REFRESH_TOKEN_REUSE_GRACE_MS,
  REFRESH_TOKEN_TTL_MS,
  normalizeResource,
  requireMcpConfig,
} from '../mcp.config';
import { invalidGrant } from './oauth-error';
import { generateOpaqueToken, hashToken, pkceChallengeFromVerifier } from './oauth-token.util';

export type TokenResponse = {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
};

/** Who is behind an MCP request. */
export type McpPrincipal = { userId: string; grantId: string };

type ValidAuthorizationRequest = {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
  resource: string;
};

/** The OAuth 2.1 authorization server behind the MCP endpoint. */
@Injectable()
export class OauthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly principals: AuthPrincipalService,
  ) {}

  validateAuthorizationRequest(input: OauthAuthorizationRequest): ValidAuthorizationRequest {
    const config = requireMcpConfig();

    if (input.clientId !== config.clientId) {
      throw new BadRequestException('Unknown OAuth client');
    }
    // Exact match only: this is what keeps a code from being sent anywhere else.
    if (!config.redirectUris.includes(input.redirectUri)) {
      throw new BadRequestException('Redirect URI is not allowed');
    }
    if (input.resource && normalizeResource(input.resource) !== config.resource) {
      throw new BadRequestException('Unknown resource');
    }

    return {
      clientId: input.clientId,
      redirectUri: input.redirectUri,
      codeChallenge: input.codeChallenge,
      state: input.state,
      resource: config.resource,
    };
  }

  /** Records the user's yes and returns where the browser goes next. */
  async approve(userId: string, request: ValidAuthorizationRequest): Promise<string> {
    const code = generateOpaqueToken('fxc');
    await this.prisma.oauthAuthorizationCode.create({
      data: {
        codeHash: hashToken(code),
        clientId: request.clientId,
        redirectUri: request.redirectUri,
        codeChallenge: request.codeChallenge,
        resource: request.resource,
        scope: MCP_SCOPE,
        expiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS),
        userId,
      },
    });
    return this.buildRedirect(request, { code });
  }

  deny(request: ValidAuthorizationRequest): string {
    return this.buildRedirect(request, { error: 'access_denied' });
  }

  async exchangeAuthorizationCode(params: {
    code: string;
    codeVerifier: string;
    clientId: string;
    redirectUri: string;
    resource?: string;
  }): Promise<TokenResponse> {
    requireMcpConfig();

    const row = await this.prisma.oauthAuthorizationCode.findUnique({
      where: { codeHash: hashToken(params.code) },
    });
    if (!row) {
      throw invalidGrant();
    }
    // A code presented twice means it leaked: kill what the first use created.
    if (row.usedAt) {
      if (row.grantId) {
        await this.revokeGrant(row.grantId);
      }
      throw invalidGrant();
    }
    if (
      row.expiresAt <= new Date() ||
      row.clientId !== params.clientId ||
      row.redirectUri !== params.redirectUri ||
      pkceChallengeFromVerifier(params.codeVerifier) !== row.codeChallenge ||
      (params.resource !== undefined && normalizeResource(params.resource) !== row.resource)
    ) {
      throw invalidGrant();
    }
    // Outside the transaction on purpose: it may query, and the e2e database
    // allows a single connection.
    await this.assertAdmin(row.userId);

    const tokens = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.oauthAuthorizationCode.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      // Lost a race with another request for the same code.
      if (claimed.count !== 1) {
        return null;
      }
      const grant = await tx.oauthGrant.create({
        data: {
          userId: row.userId,
          clientId: row.clientId,
          resource: row.resource,
          scope: row.scope,
          expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
        },
      });
      await tx.oauthAuthorizationCode.update({
        where: { id: row.id },
        data: { grantId: grant.id },
      });
      return this.issueTokens(tx, grant.id, row.scope);
    });

    if (!tokens) {
      // Same treatment as a replay; the winner's grant is known once it commits.
      const winner = await this.prisma.oauthAuthorizationCode.findUnique({
        where: { id: row.id },
        select: { grantId: true },
      });
      if (winner?.grantId) {
        await this.revokeGrant(winner.grantId);
      }
      throw invalidGrant();
    }
    return tokens;
  }

  async refresh(params: { refreshToken: string; clientId?: string }): Promise<TokenResponse> {
    requireMcpConfig();

    const row = await this.prisma.oauthToken.findUnique({
      where: { tokenHash: hashToken(params.refreshToken) },
      include: { grant: true },
    });
    if (!row || row.type !== 'REFRESH') {
      throw invalidGrant();
    }
    // A refresh token coming back long after it was rotated means it was
    // copied. Right after, it is the client repeating a request whose answer
    // it never received, and that must not cost the user their connection.
    if (row.usedAt && Date.now() - row.usedAt.getTime() > REFRESH_TOKEN_REUSE_GRACE_MS) {
      await this.revokeGrant(row.grantId);
      throw invalidGrant();
    }
    if (
      row.grant.revokedAt ||
      row.expiresAt <= new Date() ||
      (params.clientId !== undefined && row.grant.clientId !== params.clientId)
    ) {
      throw invalidGrant();
    }
    await this.assertAdmin(row.grant.userId);

    return this.prisma.$transaction(async (tx) => {
      // Only the first use starts the grace period; a repeat leaves it alone.
      await tx.oauthToken.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      // Old access tokens are left to expire on their own (at most an hour): a
      // call already in flight with one must not fail because of the rotation.
      return this.issueTokens(tx, row.grantId, row.grant.scope);
    });
  }

  async revokeGrant(grantId: string): Promise<void> {
    await this.prisma.oauthGrant.updateMany({
      where: { id: grantId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** RFC 7009: unknown tokens are not an error. */
  async revokeToken(token: string): Promise<void> {
    const row = await this.prisma.oauthToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { grantId: true },
    });
    if (row) {
      await this.revokeGrant(row.grantId);
    }
  }

  /** Null for anything that should be answered with 401. */
  async authenticateAccessToken(token: string): Promise<McpPrincipal | null> {
    const config = requireMcpConfig();

    const row = await this.prisma.oauthToken.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { grant: true },
    });
    if (
      !row ||
      row.type !== 'ACCESS' ||
      row.expiresAt <= new Date() ||
      row.grant.revokedAt ||
      row.grant.resource !== config.resource
    ) {
      return null;
    }

    const principal = await this.principals.resolve(row.grant.userId);
    if (!principal || principal.role !== 'ADMIN') {
      return null;
    }

    // Once a minute is enough for "last used", and saves a write per call.
    const lastUsedAt = row.grant.lastUsedAt?.getTime() ?? 0;
    if (Date.now() - lastUsedAt > 60_000) {
      await this.prisma.oauthGrant.update({
        where: { id: row.grantId },
        data: { lastUsedAt: new Date() },
      });
    }

    return { userId: principal.id, grantId: row.grantId };
  }

  private buildRedirect(
    request: ValidAuthorizationRequest,
    params: Record<string, string>,
  ): string {
    const url = new URL(request.redirectUri);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
    if (request.state !== undefined) {
      url.searchParams.set('state', request.state);
    }
    return url.toString();
  }

  private async assertAdmin(userId: string): Promise<void> {
    const principal = await this.principals.resolve(userId);
    if (!principal || principal.role !== 'ADMIN') {
      throw invalidGrant();
    }
  }

  private async issueTokens(
    tx: Prisma.TransactionClient,
    grantId: string,
    scope: string,
  ): Promise<TokenResponse> {
    const accessToken = generateOpaqueToken('fxa');
    const refreshToken = generateOpaqueToken('fxr');
    const now = Date.now();
    const refreshExpiresAt = new Date(now + REFRESH_TOKEN_TTL_MS);

    await tx.oauthToken.createMany({
      data: [
        {
          grantId,
          type: 'ACCESS',
          tokenHash: hashToken(accessToken),
          expiresAt: new Date(now + ACCESS_TOKEN_TTL_MS),
        },
        {
          grantId,
          type: 'REFRESH',
          tokenHash: hashToken(refreshToken),
          expiresAt: refreshExpiresAt,
        },
      ],
    });
    await tx.oauthGrant.update({ where: { id: grantId }, data: { expiresAt: refreshExpiresAt } });

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
      refresh_token: refreshToken,
      scope,
    };
  }
}
