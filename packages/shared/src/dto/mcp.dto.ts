import { z } from 'zod';

/** The authorization request as the consent page forwards it to the API. */
export const oauthAuthorizationRequestSchema = z.object({
  responseType: z.literal('code'),
  clientId: z.string().min(1).max(200),
  redirectUri: z.string().min(1).max(2000),
  codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
  codeChallengeMethod: z.literal('S256'),
  state: z.string().max(2000).optional(),
  scope: z.string().max(500).optional(),
  resource: z.string().max(2000).optional(),
});

export type OauthAuthorizationRequest = z.infer<typeof oauthAuthorizationRequestSchema>;

export const oauthAuthorizationDecisionSchema = oauthAuthorizationRequestSchema.extend({
  approve: z.boolean(),
});

export type OauthAuthorizationDecision = z.infer<typeof oauthAuthorizationDecisionSchema>;

export type OauthAuthorizationRedirect = {
  /** Where the browser must go next: the client's callback, with code or error. */
  redirectTo: string;
};

/** What an admin enters in Claude when adding the connector. */
export type McpSetupDto = {
  connectorUrl: string;
  clientId: string;
};

export type McpConnectionDto = {
  id: string;
  personName: string;
  clientId: string;
  createdAt: string;
  lastUsedAt: string | null;
};

export const MCP_CALL_OUTCOMES = ['OK', 'INVALID_INPUT', 'RATE_LIMITED', 'ERROR'] as const;
export type McpCallOutcome = (typeof MCP_CALL_OUTCOMES)[number];

export type McpCallLogDto = {
  id: string;
  createdAt: string;
  personName: string;
  tool: string;
  /** The tool arguments, as JSON text. */
  arguments: string;
  outcome: McpCallOutcome;
  rowCount: number | null;
  durationMs: number;
};

/**
 * Calls one person made in a row: someone else's call, or a long pause, starts
 * the next session. The call log shows the latest call and opens the rest on demand.
 */
export type McpCallSessionDto = {
  userId: string;
  /** When the session's first and last call were made. */
  startedAt: string;
  endedAt: string;
  /** How many calls the session holds, the latest included. */
  callCount: number;
  lastCall: McpCallLogDto;
};
