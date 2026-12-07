import { request } from './client';
import type {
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

export function listMcpCalls(params: { page: number; pageSize: number }) {
  const searchParams = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize),
  });
  return request<PaginatedResponse<McpCallLogDto>>(`/mcp-admin/calls?${searchParams.toString()}`);
}

export function deleteMcpCall(id: string) {
  return request<void>(`/mcp-admin/calls/${id}`, { method: 'DELETE' });
}
