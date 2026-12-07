import type { NextConfig } from 'next';

function apiRewriteDestination(): string | null {
  const raw = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (!raw || raw.startsWith('/')) {
    return null;
  }
  let base = raw.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) {
    base = `https://${base}`;
  }
  try {
    // Validate URL shape before wiring rewrites.
    new URL(base);
  } catch {
    return null;
  }
  return base;
}

const nextConfig: NextConfig = {
  devIndicators: false,
  // @fabxpert/shared ships TypeScript source (exports ./src/index.ts).
  transpilePackages: ['@fabxpert/shared'],
  async rewrites() {
    const upstream = apiRewriteDestination();
    if (!upstream) {
      return [];
    }
    return [
      {
        source: '/api/:path*',
        destination: `${upstream}/:path*`,
      },
      // The MCP server and its OAuth endpoints live on the API but must be
      // reachable on this origin (feature-docs/mcp-server.md). `/oauth/authorize`
      // is missing on purpose: that one is a page of this app.
      { source: '/mcp', destination: `${upstream}/mcp` },
      { source: '/oauth/token', destination: `${upstream}/oauth/token` },
      { source: '/oauth/revoke', destination: `${upstream}/oauth/revoke` },
      {
        source: '/.well-known/oauth-protected-resource',
        destination: `${upstream}/.well-known/oauth-protected-resource`,
      },
      {
        source: '/.well-known/oauth-protected-resource/:path*',
        destination: `${upstream}/.well-known/oauth-protected-resource/:path*`,
      },
      {
        source: '/.well-known/oauth-authorization-server',
        destination: `${upstream}/.well-known/oauth-authorization-server`,
      },
    ];
  },
  async headers() {
    return [
      {
        // The consent screen must never be shown inside another site's frame.
        source: '/oauth/authorize',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ];
  },
  async redirects() {
    // Legacy Romanian URLs → English routes (sidebar uses English paths).
    return [
      { source: '/proiecte', destination: '/projects', permanent: true },
      { source: '/companii', destination: '/companies', permanent: true },
      { source: '/persoane', destination: '/people', permanent: true },
      { source: '/pontaje', destination: '/timesheets', permanent: true },
      { source: '/utilizatori', destination: '/admin', permanent: true },
      { source: '/users', destination: '/admin', permanent: true },
      { source: '/administrare', destination: '/admin', permanent: true },
    ];
  },
};

export default nextConfig;
