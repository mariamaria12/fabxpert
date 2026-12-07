import { NotFoundException } from '@nestjs/common';

export const MCP_SCOPE = 'fabxpert:read';
export const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** How long a refresh token still works after its first use, for a client repeating a lost request. */
export const REFRESH_TOKEN_REUSE_GRACE_MS = 60 * 1000;

const DEFAULT_CLIENT_ID = 'fabxpert-claude';
const DEFAULT_REDIRECT_URIS = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
];

export type McpConfig = {
  /** Public origin the MCP and OAuth endpoints are reached at, no trailing slash. */
  publicBaseUrl: string;
  /** The MCP server URL; access tokens are issued for exactly this value. */
  resource: string;
  /** The consent page in the web app. */
  authorizeUrl: string;
  clientId: string;
  redirectUris: string[];
};

function trimUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

/** Null when the feature is switched off (MCP_PUBLIC_BASE_URL not set). */
export function getMcpConfig(): McpConfig | null {
  const base = process.env.MCP_PUBLIC_BASE_URL?.trim();
  if (!base) {
    return null;
  }
  const publicBaseUrl = trimUrl(base);
  const redirectUris = (process.env.MCP_OAUTH_REDIRECT_URIS ?? '')
    .split(',')
    .map((uri) => uri.trim())
    .filter(Boolean);

  return {
    publicBaseUrl,
    resource: `${publicBaseUrl}/mcp`,
    authorizeUrl: process.env.MCP_AUTHORIZE_URL?.trim() || `${publicBaseUrl}/oauth/authorize`,
    clientId: process.env.MCP_OAUTH_CLIENT_ID?.trim() || DEFAULT_CLIENT_ID,
    redirectUris: redirectUris.length > 0 ? redirectUris : DEFAULT_REDIRECT_URIS,
  };
}

/** Every endpoint of the feature starts with this: off means "does not exist". */
export function requireMcpConfig(): McpConfig {
  const config = getMcpConfig();
  if (!config) {
    throw new NotFoundException();
  }
  return config;
}

/** Same resource regardless of a trailing slash. */
export function normalizeResource(value: string): string {
  return trimUrl(value);
}
