import { request } from './client';
import type {
  McpCallSessionDto,
  McpCallLogDto,
  McpConnectionDto,
  McpSetupDto,
  OauthAuthorizationDecision,
  OauthAuthorizationRedirect,
  OauthAuthorizationRequest,
} from '../dto/mcp.dto';
import type { PaginatedResponse } from '../dto/pagination.dto';

export function checkOauthAuthorization(input: OauthAuthorizationRequest) {
  return request<{ valid: true }>('/oauth/authorize/check', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function decideOauthAuthorization(input: OauthAuthorizationDecision) {
  return request<OauthAuthorizationRedirect>('/oauth/authorize/decision', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function getMcpSetup() {
  return request<McpSetupDto>('/mcp-admin/setup');
}

export function listMcpConnections() {
  return request<McpConnectionDto[]>('/mcp-admin/connections');
}

export function revokeMcpConnection(id: string) {
  return request<void>(`/mcp-admin/connections/${id}/revoke`, { method: 'POST' });
}

/** `userId`, `from` and `to` (instants, both included) narrow the list to one session. */
export function listMcpCalls(params: {
  page: number;
  pageSize: number;
  userId?: string;
  from?: string;
  to?: string;
}) {
  const searchParams = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize),
  });
  if (params.userId) {
    searchParams.set('userId', params.userId);
  }
  if (params.from) {
    searchParams.set('from', params.from);
  }
  if (params.to) {
    searchParams.set('to', params.to);
  }
  return request<PaginatedResponse<McpCallLogDto>>(`/mcp-admin/calls?${searchParams.toString()}`);
}

export function listMcpCallSessions(params: { page: number; pageSize: number }) {
  const searchParams = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize),
  });
  return request<PaginatedResponse<McpCallSessionDto>>(
    `/mcp-admin/call-sessions?${searchParams.toString()}`,
  );
}

export function deleteMcpCall(id: string) {
  return request<void>(`/mcp-admin/calls/${id}`, { method: 'DELETE' });
}
