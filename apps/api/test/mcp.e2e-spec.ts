import { createHash, randomBytes } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { AuthUserCache } from '../src/auth/auth-user-cache.service';
import { CATALOG, ENTITY_NAMES } from '../src/mcp/mcp-catalog';
import { createTestApp } from './helpers/app';
import { authHeader, login } from './helpers/auth';
import { getTestPrisma } from './helpers/database';
import { E2E_PASSWORD, FIXTURES } from './helpers/fixtures';

const PUBLIC_BASE_URL = 'https://fabxpert.test';
const CLIENT_ID = 'fabxpert-claude';
const REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback';
const STATE = 'e2e-state';

// Values no tool may ever return; the whitelist tests look for them.
const SECRETS = {
  personEmail: 'secret.person@e2e.test',
  personPhone: '+40700000001',
  contactPerson: 'E2E Secret Contact',
  contactPersonPhone: '+40700000003',
  medicalReason: 'e2e-secret-medical-reason',
} as const;

// Private until December 2026, readable since: the customer asked for all data.
const TIMESHEET_NOTE = 'E2E notă pontaj';
const MANUAL_NOTE = 'E2E subcontractat';
const COMPANY_EMAIL = 'office.company@e2e.test';
const COMPANY_PHONE = '+40700000002';

/** Columns no catalog entry may name, per Prisma model. */
const PRIVATE_COLUMNS: Record<string, string[]> = {
  person: ['phone', 'email', 'deletedAt'],
  user: ['email', 'passwordHash', 'sessionsValidFrom', 'deletedAt'],
  company: ['contactPerson', 'contactPersonPhone', 'deletedAt'],
};
const PRIVATE_MODELS = [
  'PushSubscription',
  'OauthAuthorizationCode',
  'OauthGrant',
  'OauthToken',
  'McpCallLog',
];

const TRACKED_ACTIVITY = 'E2E Tracked Welding';
const WORK_DAY = '2026-11-03';
const ALLOWED_KEYS = new Set([
  'proiecte',
  'cod',
  'nume',
  'denumire_lucrare',
  'client',
  'finisaj',
  'status',
  'data_start',
  'termen',
  'greutate_kg',
  'gata_de_executie',
  'intern',
  'pe_santier',
  'progres_procent',
  'nr_ansamble',
  'ansamble_fara_greutate',
  'next_cursor',
  'proiect',
  'activitati_urmarite',
  'id',
  'ansamble',
  'marca',
  'cantitate',
  'profil',
  'lungime_mm',
  'greutate_buc_kg',
  'activitati',
  'activitate_id',
  'activitate',
  'cantitate_facuta',
  'din_care_manual',
  'bifari',
  'data',
  'sursa',
  'coloane',
  'randuri',
  'culoare',
  'se_bifeaza_pe_ansamble',
  'activa',
  // The generic tools: fixed keys around column names, which are values.
  'entitate',
  'entitati',
  'descriere',
  'campuri',
  'camp',
  'tip',
  'valori',
  'total',
  'randuri_analizate',
]);

const LEAVE_REASON = 'E2E concediu de odihnă';

type ToolResult = { isError?: boolean; content: { type: string; text: string }[] };
type Tick = { data: string; cantitate: number; sursa: string };
type AssemblyRow = {
  marca: string;
  activitati: {
    activitate: string;
    cantitate_facuta: number;
    din_care_manual: number;
    bifari: Tick[];
  }[];
};
type ProjectRow = { cod: string; nr_ansamble: number; ansamble_fara_greutate: number };
type TablePayload = {
  coloane: string[];
  randuri: unknown[][];
  total?: number;
  next_cursor?: string | null;
};

// Read on every request, so setting it here switches the feature on for this file.
process.env.MCP_PUBLIC_BASE_URL = PUBLIC_BASE_URL;

function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** The consent page's "Permite" / "Refuză" call. */
function decide(
  app: INestApplication,
  cookieHeader: string,
  challenge: string,
  overrides: Record<string, unknown> = {},
): request.Test {
  return request(app.getHttpServer())
    .post('/oauth/authorize/decision')
    .set(authHeader(cookieHeader))
    .send({
      responseType: 'code',
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      state: STATE,
      approve: true,
      ...overrides,
    });
}

function codeFrom(response: request.Response): string {
  const code = new URL(response.body.redirectTo as string).searchParams.get('code');
  if (!code) {
    throw new Error('The redirect carries no code');
  }
  return code;
}

function exchange(
  app: INestApplication,
  code: string,
  verifier: string,
  overrides: Record<string, string> = {},
): request.Test {
  return request(app.getHttpServer())
    .post('/oauth/token')
    .type('form')
    .send({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      ...overrides,
    });
}

function refresh(app: INestApplication, refreshToken: string): request.Test {
  return request(app.getHttpServer())
    .post('/oauth/token')
    .type('form')
    .send({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: CLIENT_ID });
}

function rpc(
  app: INestApplication,
  accessToken: string,
  method: string,
  params?: Record<string, unknown>,
): request.Test {
  return request(app.getHttpServer())
    .post('/mcp')
    .set('Authorization', `Bearer ${accessToken}`)
    .set('Accept', 'application/json, text/event-stream')
    .send({ jsonrpc: '2.0', id: 1, method, params });
}

async function callTool(
  app: INestApplication,
  accessToken: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolResult> {
  const response = await rpc(app, accessToken, 'tools/call', { name, arguments: args });
  expect(response.status).toBe(200);
  return response.body.result as ToolResult;
}

/** The data of a successful call; a failed one carries a message, not JSON. */
function payloadOf<T>(result: ToolResult): T {
  expect(result.isError).toBeUndefined();
  return JSON.parse(result.content[0].text) as T;
}

function collectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((item) => collectKeys(item, keys));
  } else if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      keys.add(key);
      collectKeys(child, keys);
    }
  }
  return keys;
}

describe('MCP server (e2e)', () => {
  let app: INestApplication;
  let adminCookie: string;
  let employeeCookie: string;

  /** A fresh code for the admin, with the verifier that redeems it. */
  async function authorize(): Promise<{ code: string; verifier: string }> {
    const { verifier, challenge } = pkcePair();
    const response = await decide(app, adminCookie, challenge);
    expect(response.status).toBe(200);
    return { code: codeFrom(response), verifier };
  }

  /** The whole sign-in, as Claude does it. */
  async function connect(): Promise<{ accessToken: string; refreshToken: string }> {
    const { code, verifier } = await authorize();
    const response = await exchange(app, code, verifier);
    expect(response.status).toBe(200);
    return {
      accessToken: response.body.access_token as string,
      refreshToken: response.body.refresh_token as string,
    };
  }

  async function grantOf(token: string) {
    const row = await getTestPrisma().oauthToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { grant: true },
    });
    if (!row) {
      throw new Error('Token not found');
    }
    return row.grant;
  }

  beforeAll(async () => {
    app = await createTestApp();
    adminCookie = (await login(app, FIXTURES.users.admin.email, E2E_PASSWORD)).cookieHeader;
    employeeCookie = (await login(app, FIXTURES.users.employee1.email, E2E_PASSWORD)).cookieHeader;
    await seedToolData();
  });

  /** What the tools read, with private values next to it that they must skip. */
  async function seedToolData(): Promise<void> {
    const prisma = getTestPrisma();
    const projectId = FIXTURES.projects.ready.id;

    await prisma.person.update({
      where: { id: FIXTURES.persons.employee1.id },
      data: { email: SECRETS.personEmail, phone: SECRETS.personPhone },
    });
    await prisma.company.update({
      where: { id: FIXTURES.companies.c1.id },
      data: {
        email: COMPANY_EMAIL,
        phone: COMPANY_PHONE,
        contactPerson: SECRETS.contactPerson,
        contactPersonPhone: SECRETS.contactPersonPhone,
      },
    });

    const activity = await prisma.activity.create({
      data: { name: TRACKED_ACTIVITY, tracksAssemblies: true },
    });
    const logged = await prisma.projectAssembly.create({
      data: { projectId, name: 'E2E/1', quantity: 5, position: 1, weightPerPiece: 12.5 },
    });
    const closedByHand = await prisma.projectAssembly.create({
      data: { projectId, name: 'E2E/2', quantity: 4, position: 2, weightPerPiece: null },
    });
    await prisma.timesheet.create({
      data: {
        personId: FIXTURES.persons.employee1.id,
        userId: FIXTURES.users.employee1.id,
        projectId,
        activityId: activity.id,
        // Local midnight, the way the API stores a work day.
        workDate: new Date(2026, 10, 3),
        durationMinutes: 480,
        notes: TIMESHEET_NOTE,
        assemblies: {
          create: { assemblyId: logged.id, activityId: activity.id, quantityDone: 3 },
        },
      },
    });
    await prisma.assemblyManualProgress.create({
      data: {
        assemblyId: closedByHand.id,
        activityId: activity.id,
        quantityDone: 2,
        note: MANUAL_NOTE,
        markedById: FIXTURES.users.admin.id,
      },
    });
    // Mon 9 to Fri 13 November 2026: five working days.
    await prisma.leaveRequest.create({
      data: {
        personId: FIXTURES.persons.employee1.id,
        type: 'ODIHNA',
        status: 'APROBAT',
        startDate: new Date(2026, 10, 9),
        endDate: new Date(2026, 10, 13),
        reason: LEAVE_REASON,
      },
    });
    await prisma.leaveRequest.create({
      data: {
        personId: FIXTURES.persons.employee1.id,
        type: 'ODIHNA',
        status: 'RESPINS',
        startDate: new Date(2026, 10, 20),
        endDate: new Date(2026, 10, 20),
        deletedAt: new Date(),
      },
    });
    // Medical leave on Mon 16 and Tue 17 November: health data, never shown.
    await prisma.leaveRequest.create({
      data: {
        personId: FIXTURES.persons.employee1.id,
        type: 'MEDICAL',
        status: 'APROBAT',
        startDate: new Date(2026, 10, 16),
        endDate: new Date(2026, 10, 17),
        reason: SECRETS.medicalReason,
      },
    });
    // Two hours off in lieu on Thu 26 November: not a day off.
    await prisma.leaveRequest.create({
      data: {
        personId: FIXTURES.persons.employee1.id,
        type: 'RECUPERARE',
        status: 'IN_ASTEPTARE',
        startDate: new Date(2026, 10, 26),
        endDate: new Date(2026, 10, 26),
        durationMinutes: 120,
      },
    });
  }

  afterAll(async () => {
    await app.close();
  });

  describe('discovery and feature switch', () => {
    it('protected-resource metadata is served on both well-known paths', async () => {
      for (const path of [
        '/.well-known/oauth-protected-resource/mcp',
        '/.well-known/oauth-protected-resource',
      ]) {
        const response = await request(app.getHttpServer()).get(path);
        expect(response.status).toBe(200);
        expect(response.body.resource).toBe(`${PUBLIC_BASE_URL}/mcp`);
        expect(response.body.authorization_servers).toEqual([PUBLIC_BASE_URL]);
      }
    });

    it('authorization-server metadata requires PKCE and offers no registration', async () => {
      const response = await request(app.getHttpServer()).get(
        '/.well-known/oauth-authorization-server',
      );
      expect(response.status).toBe(200);
      expect(response.body.issuer).toBe(PUBLIC_BASE_URL);
      expect(response.body.code_challenge_methods_supported).toEqual(['S256']);
      expect(response.body.token_endpoint).toBe(`${PUBLIC_BASE_URL}/oauth/token`);
      expect(response.body).not.toHaveProperty('registration_endpoint');
    });

    it('switched off → the public endpoints do not exist', async () => {
      delete process.env.MCP_PUBLIC_BASE_URL;
      try {
        // One at a time: parallel supertest calls on one server reset each other.
        const server = app.getHttpServer();
        const statuses = [
          (await request(server).get('/.well-known/oauth-protected-resource/mcp')).status,
          (await request(server).get('/.well-known/oauth-authorization-server')).status,
          (
            await request(server)
              .post('/oauth/token')
              .type('form')
              .send({ grant_type: 'refresh_token' })
          ).status,
          (await request(server).post('/oauth/revoke').type('form').send({ token: 'x' })).status,
        ];
        expect(statuses).toEqual([404, 404, 404, 404]);
      } finally {
        process.env.MCP_PUBLIC_BASE_URL = PUBLIC_BASE_URL;
      }
    });
  });

  describe('consent', () => {
    it('without a session → 401', async () => {
      const response = await request(app.getHttpServer())
        .post('/oauth/authorize/decision')
        .send({ approve: true });
      expect(response.status).toBe(401);
    });

    it('an employee may not approve → 403', async () => {
      const response = await decide(app, employeeCookie, pkcePair().challenge);
      expect(response.status).toBe(403);
    });

    it('unknown client or redirect URI → 400', async () => {
      const { challenge } = pkcePair();
      const unknownClient = await decide(app, adminCookie, challenge, { clientId: 'someone-else' });
      const foreignRedirect = await decide(app, adminCookie, challenge, {
        redirectUri: 'https://evil.example/callback',
      });
      expect(unknownClient.status).toBe(400);
      expect(foreignRedirect.status).toBe(400);
    });

    it('PKCE "plain" is refused → 400', async () => {
      const response = await decide(app, adminCookie, pkcePair().challenge, {
        codeChallengeMethod: 'plain',
      });
      expect(response.status).toBe(400);
    });

    it('a form post is refused → 415', async () => {
      const response = await request(app.getHttpServer())
        .post('/oauth/authorize/decision')
        .set(authHeader(adminCookie))
        .type('form')
        .send({ clientId: CLIENT_ID, approve: 'true' });
      expect(response.status).toBe(415);
    });

    it('refusing sends the client back with access_denied and no code', async () => {
      const response = await decide(app, adminCookie, pkcePair().challenge, { approve: false });
      expect(response.status).toBe(200);
      const redirect = new URL(response.body.redirectTo as string);
      expect(redirect.searchParams.get('error')).toBe('access_denied');
      expect(redirect.searchParams.get('state')).toBe(STATE);
      expect(redirect.searchParams.has('code')).toBe(false);
    });

    it('approving sends the client back with a code and the state', async () => {
      const response = await decide(app, adminCookie, pkcePair().challenge);
      expect(response.status).toBe(200);
      const redirectTo = response.body.redirectTo as string;
      expect(redirectTo.startsWith(`${REDIRECT_URI}?`)).toBe(true);
      const redirect = new URL(redirectTo);
      expect(redirect.searchParams.get('code')).toBeTruthy();
      expect(redirect.searchParams.get('state')).toBe(STATE);
    });
  });

  describe('token endpoint', () => {
    it('a valid code is exchanged for a token pair', async () => {
      const { code, verifier } = await authorize();
      const response = await exchange(app, code, verifier);

      expect(response.status).toBe(200);
      expect(response.body.token_type).toBe('Bearer');
      expect(response.body.expires_in).toBe(3600);
      expect(response.body.scope).toBe('fabxpert:read');
      expect(typeof response.body.access_token).toBe('string');
      expect(typeof response.body.refresh_token).toBe('string');
    });

    it('a wrong verifier → invalid_grant', async () => {
      const { code } = await authorize();
      const response = await exchange(app, code, pkcePair().verifier);
      expect(response.status).toBe(400);
      expect(response.body.error).toBe('invalid_grant');
    });

    it('a different redirect URI → invalid_grant', async () => {
      const { code, verifier } = await authorize();
      const response = await exchange(app, code, verifier, {
        redirect_uri: 'https://claude.com/api/mcp/auth_callback',
      });
      expect(response.status).toBe(400);
      expect(response.body.error).toBe('invalid_grant');
    });

    it('a resource other than this server → invalid_grant', async () => {
      const { code, verifier } = await authorize();
      const response = await exchange(app, code, verifier, {
        resource: 'https://other.example/mcp',
      });
      expect(response.status).toBe(400);
      expect(response.body.error).toBe('invalid_grant');
    });

    it('a code used twice is refused and revokes what the first use created', async () => {
      const { code, verifier } = await authorize();
      const first = await exchange(app, code, verifier);
      const second = await exchange(app, code, verifier);

      expect(first.status).toBe(200);
      expect(second.status).toBe(400);
      expect((await grantOf(first.body.access_token as string)).revokedAt).not.toBeNull();
    });

    it('refreshing rotates the pair', async () => {
      const { accessToken, refreshToken } = await connect();
      const response = await refresh(app, refreshToken);

      expect(response.status).toBe(200);
      expect(response.body.access_token).not.toBe(accessToken);
      expect(response.body.refresh_token).not.toBe(refreshToken);
      expect((await grantOf(response.body.access_token as string)).revokedAt).toBeNull();
    });

    it('a refresh repeated right away works again and keeps the connection', async () => {
      const { refreshToken } = await connect();
      const first = await refresh(app, refreshToken);
      // What a client does when the first answer never reached it.
      const retry = await refresh(app, refreshToken);

      expect(first.status).toBe(200);
      expect(retry.status).toBe(200);
      expect(retry.body.access_token).not.toBe(first.body.access_token);
      expect((await grantOf(retry.body.access_token as string)).revokedAt).toBeNull();
      expect((await rpc(app, retry.body.access_token as string, 'tools/list')).status).toBe(200);
    });

    it('a refresh token reused after the grace period is refused and revokes the connection', async () => {
      const { refreshToken } = await connect();
      const first = await refresh(app, refreshToken);
      expect(first.status).toBe(200);

      // As if the first use had been two minutes ago.
      await getTestPrisma().oauthToken.update({
        where: { tokenHash: sha256(refreshToken) },
        data: { usedAt: new Date(Date.now() - 2 * 60 * 1000) },
      });
      const replay = await refresh(app, refreshToken);

      expect(replay.status).toBe(400);
      expect(replay.body.error).toBe('invalid_grant');
      expect((await grantOf(first.body.access_token as string)).revokedAt).not.toBeNull();
      expect((await rpc(app, first.body.access_token as string, 'tools/list')).status).toBe(401);
    });

    it('an access token cannot be used as a refresh token', async () => {
      const { accessToken } = await connect();
      const response = await refresh(app, accessToken);
      expect(response.status).toBe(400);
    });

    it('unknown grant type → unsupported_grant_type', async () => {
      const response = await request(app.getHttpServer())
        .post('/oauth/token')
        .type('form')
        .send({ grant_type: 'password', username: 'a', password: 'b' });
      expect(response.status).toBe(400);
      expect(response.body.error).toBe('unsupported_grant_type');
    });

    it('only hashes are stored, never the tokens themselves', async () => {
      const { accessToken, refreshToken } = await connect();
      const prisma = getTestPrisma();

      const plain = await prisma.oauthToken.count({
        where: { tokenHash: { in: [accessToken, refreshToken] } },
      });
      const hashed = await prisma.oauthToken.count({
        where: { tokenHash: { in: [sha256(accessToken), sha256(refreshToken)] } },
      });
      expect(plain).toBe(0);
      expect(hashed).toBe(2);
    });

    it('revoking a token ends its connection', async () => {
      const { accessToken, refreshToken } = await connect();
      const revoked = await request(app.getHttpServer())
        .post('/oauth/revoke')
        .type('form')
        .send({ token: refreshToken });

      expect(revoked.status).toBe(200);
      expect((await grantOf(accessToken)).revokedAt).not.toBeNull();
      expect((await refresh(app, refreshToken)).status).toBe(400);
    });
  });
  describe('MCP endpoint', () => {
    let accessToken: string;

    beforeAll(async () => {
      accessToken = (await connect()).accessToken;
    });

    it('without a token → 401 that points at the metadata', async () => {
      const response = await request(app.getHttpServer())
        .post('/mcp')
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect(response.status).toBe(401);
      expect(response.headers['www-authenticate']).toContain(
        `resource_metadata="${PUBLIC_BASE_URL}/.well-known/oauth-protected-resource/mcp"`,
      );
    });

    it('a made-up token → 401', async () => {
      const response = await rpc(app, 'fxa_not-a-real-token', 'tools/list');
      expect(response.status).toBe(401);
    });

    it('a refresh token is not accepted as an access token → 401', async () => {
      const { refreshToken } = await connect();
      const response = await rpc(app, refreshToken, 'tools/list');
      expect(response.status).toBe(401);
    });

    it('switched off → 404 even with a valid token', async () => {
      delete process.env.MCP_PUBLIC_BASE_URL;
      try {
        const response = await rpc(app, accessToken, 'tools/list');
        expect(response.status).toBe(404);
      } finally {
        process.env.MCP_PUBLIC_BASE_URL = PUBLIC_BASE_URL;
      }
    });

    it('the handshake works', async () => {
      const response = await rpc(app, accessToken, 'initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'e2e', version: '1.0.0' },
      });
      expect(response.status).toBe(200);
      expect(response.body.result.serverInfo.name).toBe('fabxpert');
      expect(response.body.result.capabilities).toEqual({ tools: {} });
    });

    it('lists exactly the nine tools, all marked read-only', async () => {
      const response = await rpc(app, accessToken, 'tools/list');
      expect(response.status).toBe(200);

      const tools = response.body.result.tools as {
        name: string;
        inputSchema: { type: string };
        annotations: { readOnlyHint: boolean };
      }[];
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        'activitati',
        'agregare',
        'ansamble_proiect',
        'concedii',
        'ghid',
        'interogare',
        'lista_proiecte',
        'pontaj',
        'structura_date',
      ]);
      for (const tool of tools) {
        expect(tool.annotations.readOnlyHint).toBe(true);
        expect(tool.inputSchema.type).toBe('object');
      }
    });

    it('ghid lists its chapters, then returns the text of the ones asked for', async () => {
      type Contents = { capitole: { capitol: string; titlu: string; intrebari: string[] }[] };
      const contents = await callTool(app, accessToken, 'ghid');
      const { capitole } = JSON.parse(contents.content[0].text) as Contents;

      expect(capitole.length).toBeGreaterThan(10);
      for (const chapter of capitole) {
        expect(chapter.titlu).not.toBe(chapter.capitol);
        expect(chapter.intrebari.length).toBeGreaterThan(0);
      }

      const answer = await callTool(app, accessToken, 'ghid', { capitole: ['proiecte'] });
      const read = JSON.parse(answer.content[0].text) as {
        capitole: { capitol: string; text: string }[];
      };
      expect(read.capitole.map((chapter) => chapter.capitol)).toEqual(['proiecte']);
      expect(read.capitole[0].text).toContain('## Cum adaug un proiect?');
    });

    it('ghid explains how to ask for a feature, with the architecture beside it', async () => {
      const answer = await callTool(app, accessToken, 'ghid', {
        capitole: ['cereri-de-functionalitati', 'arhitectura'],
      });
      const { capitole } = JSON.parse(answer.content[0].text) as {
        capitole: { capitol: string; text: string }[];
      };

      expect(capitole.map((chapter) => chapter.capitol)).toEqual([
        'arhitectura',
        'cereri-de-functionalitati',
      ]);
      expect(capitole[1].text).toContain('CERERE FABXPERT:');
    });

    it('ghid refuses a chapter that does not exist', async () => {
      const result = await callTool(app, accessToken, 'ghid', { capitole: ['salarii'] });
      expect(result.isError).toBe(true);
    });

    it('GET and DELETE are not allowed → 405', async () => {
      const server = app.getHttpServer();
      const get = await request(server).get('/mcp').set('Authorization', `Bearer ${accessToken}`);
      const del = await request(server)
        .delete('/mcp')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(get.status).toBe(405);
      expect(del.status).toBe(405);
    });

    it('lista_proiecte returns live projects with their assembly counts', async () => {
      const { proiecte } = payloadOf<{ proiecte: ProjectRow[] }>(
        await callTool(app, accessToken, 'lista_proiecte'),
      );
      const codes = proiecte.map((project) => project.cod);
      expect(codes).toContain(FIXTURES.projects.ready.code);
      expect(codes).not.toContain(FIXTURES.projects.deleted.code);

      const ready = proiecte.find((project) => project.cod === FIXTURES.projects.ready.code);
      expect(ready).toMatchObject({
        client: FIXTURES.companies.c1.name,
        nr_ansamble: 2,
        ansamble_fara_greutate: 1,
      });
    });

    it('lista_proiecte filters by status', async () => {
      const { proiecte } = payloadOf<{ proiecte: ProjectRow[] }>(
        await callTool(app, accessToken, 'lista_proiecte', { status: 'FINALIZAT' }),
      );
      expect(proiecte).toEqual([]);
    });

    it('ansamble_proiect returns both kinds of tick with their day', async () => {
      const payload = payloadOf<{
        proiect: { cod: string };
        activitati_urmarite: { nume: string }[];
        ansamble: AssemblyRow[];
      }>(
        await callTool(app, accessToken, 'ansamble_proiect', { cod: FIXTURES.projects.ready.code }),
      );

      expect(payload.proiect.cod).toBe(FIXTURES.projects.ready.code);
      expect(payload.activitati_urmarite.map((activity) => activity.nume)).toContain(
        TRACKED_ACTIVITY,
      );
      expect(payload.ansamble.map((assembly) => assembly.marca)).toEqual(['E2E/1', 'E2E/2']);

      const [logged, closedByHand] = payload.ansamble;
      expect(logged.activitati).toEqual([
        expect.objectContaining({
          activitate: TRACKED_ACTIVITY,
          cantitate_facuta: 3,
          din_care_manual: 0,
          bifari: [{ data: WORK_DAY, cantitate: 3, sursa: 'pontaj' }],
        }),
      ]);
      expect(closedByHand.activitati[0]).toMatchObject({ cantitate_facuta: 2, din_care_manual: 2 });
      expect(closedByHand.activitati[0].bifari).toEqual([
        expect.objectContaining({ cantitate: 2, sursa: 'manual' }),
      ]);
    });

    it('ansamble_proiect with an unknown code → an error result', async () => {
      const result = await callTool(app, accessToken, 'ansamble_proiect', { cod: 'NO-SUCH-CODE' });
      expect(result.isError).toBe(true);
    });

    it('pontaj returns the rows of the interval, with the note', async () => {
      const payload = payloadOf<{ coloane: string[]; randuri: unknown[][] }>(
        await callTool(app, accessToken, 'pontaj', { de_la: '2026-11-01', pana_la: '2026-11-30' }),
      );
      expect(payload.coloane).toEqual([
        'data',
        'persoana',
        'activitate',
        'cod_proiect',
        'minute',
        'nota',
      ]);
      expect(payload.randuri).toContainEqual([
        WORK_DAY,
        'EmployeeOne E2E',
        TRACKED_ACTIVITY,
        FIXTURES.projects.ready.code,
        480,
        TIMESHEET_NOTE,
      ]);
    });

    it('pontaj includes both ends of the interval', async () => {
      const payload = payloadOf<{ randuri: unknown[][] }>(
        await callTool(app, accessToken, 'pontaj', { de_la: WORK_DAY, pana_la: WORK_DAY }),
      );
      expect(payload.randuri).toHaveLength(1);
    });

    it('pontaj refuses bad intervals and accepts exactly 92 days', async () => {
      const tooLong = await callTool(app, accessToken, 'pontaj', {
        de_la: '2026-01-01',
        pana_la: '2026-04-04',
      });
      const reversed = await callTool(app, accessToken, 'pontaj', {
        de_la: '2026-03-02',
        pana_la: '2026-03-01',
      });
      const notADay = await callTool(app, accessToken, 'pontaj', {
        de_la: '2026-02-31',
        pana_la: '2026-03-01',
      });
      const longestAllowed = await callTool(app, accessToken, 'pontaj', {
        de_la: '2026-01-01',
        pana_la: '2026-04-03',
      });

      expect(tooLong.isError).toBe(true);
      expect(reversed.isError).toBe(true);
      expect(notADay.isError).toBe(true);
      expect(longestAllowed.isError).toBeUndefined();
    });

    it('activitati includes inactive activities, marked as such', async () => {
      const { activitati } = payloadOf<{ activitati: { id: string; activa: boolean }[] }>(
        await callTool(app, accessToken, 'activitati'),
      );
      const inactive = activitati.find((row) => row.id === FIXTURES.activities.inactive.id);
      expect(inactive?.activa).toBe(false);
    });

    it('concedii returns the requests overlapping the interval, with the reason, never medical leave', async () => {
      const payload = payloadOf<{ coloane: string[]; randuri: unknown[][] }>(
        await callTool(app, accessToken, 'concedii', {
          de_la: '2026-11-13',
          pana_la: '2026-11-30',
        }),
      );
      expect(payload.coloane).toEqual([
        'persoana',
        'tip',
        'status',
        'de_la',
        'pana_la',
        'zile_lucratoare',
        'minute',
        'motiv',
      ]);
      // The medical leave on the 16th and the deleted request on the 20th stay
      // out; hours off count no days.
      expect(payload.randuri).toEqual([
        ['EmployeeOne E2E', 'ODIHNA', 'APROBAT', '2026-11-09', '2026-11-13', 5, null, LEAVE_REASON],
        [
          'EmployeeOne E2E',
          'RECUPERARE',
          'IN_ASTEPTARE',
          '2026-11-26',
          '2026-11-26',
          null,
          120,
          null,
        ],
      ]);
    });

    it('concedii filters by status and refuses bad intervals', async () => {
      const rejected = payloadOf<{ randuri: unknown[][] }>(
        await callTool(app, accessToken, 'concedii', {
          de_la: '2026-11-01',
          pana_la: '2026-11-30',
          status: 'RESPINS',
        }),
      );
      const tooLong = await callTool(app, accessToken, 'concedii', {
        de_la: '2025-01-01',
        pana_la: '2026-01-03',
      });
      const reversed = await callTool(app, accessToken, 'concedii', {
        de_la: '2026-03-02',
        pana_la: '2026-03-01',
      });
      const badStatus = await callTool(app, accessToken, 'concedii', {
        de_la: '2026-11-01',
        pana_la: '2026-11-30',
        status: 'ANULAT',
      });

      expect(rejected.randuri).toEqual([]);
      expect(tooLong.isError).toBe(true);
      expect(reversed.isError).toBe(true);
      expect(badStatus.isError).toBe(true);
    });

    it('no tool returns a field outside the agreed list, or any private value', async () => {
      const results = [
        await callTool(app, accessToken, 'lista_proiecte'),
        await callTool(app, accessToken, 'ansamble_proiect', { cod: FIXTURES.projects.ready.code }),
        await callTool(app, accessToken, 'pontaj', { de_la: '2026-11-01', pana_la: '2026-11-30' }),
        await callTool(app, accessToken, 'concedii', {
          de_la: '2026-11-01',
          pana_la: '2026-11-30',
        }),
        await callTool(app, accessToken, 'activitati'),
      ];
      const texts = results.map((result) => result.content[0].text);

      const keys = new Set<string>();
      texts.forEach((text) => collectKeys(JSON.parse(text), keys));
      expect([...keys].filter((key) => !ALLOWED_KEYS.has(key))).toEqual([]);

      const everything = texts.join('\n');
      for (const secret of Object.values(SECRETS)) {
        expect(everything).not.toContain(secret);
      }
      expect(everything).not.toContain(FIXTURES.users.employee1.email);
    });
  });

  describe('generic tools', () => {
    let accessToken: string;

    beforeAll(async () => {
      accessToken = (await connect()).accessToken;
    });

    function interogare(args: Record<string, unknown>): Promise<ToolResult> {
      return callTool(app, accessToken, 'interogare', args);
    }

    function agregare(args: Record<string, unknown>): Promise<ToolResult> {
      return callTool(app, accessToken, 'agregare', args);
    }

    it('the catalog names only real columns and relations, and none of the private ones', () => {
      const models = new Map(
        Prisma.dmmf.datamodel.models.map((model) => [
          model.name.charAt(0).toLowerCase() + model.name.slice(1),
          model,
        ]),
      );
      const problems: string[] = [];
      for (const [entityName, entity] of Object.entries(CATALOG)) {
        const model = models.get(entity.model);
        if (!model) {
          problems.push(`${entityName}: no model ${entity.model}`);
          continue;
        }
        if (PRIVATE_MODELS.includes(model.name)) {
          problems.push(`${entityName}: private model ${model.name}`);
        }
        const fieldOf = (name: string) => model.fields.find((field) => field.name === name);
        for (const [name, field] of Object.entries(entity.fields)) {
          if (field.kind === 'relation') {
            const relation = fieldOf(field.relation);
            const target = CATALOG[field.entity].model;
            if (
              relation?.kind !== 'object' ||
              relation.isList ||
              relation.type.charAt(0).toLowerCase() + relation.type.slice(1) !== target
            ) {
              problems.push(`${entityName}.${name}: not a to-one relation to ${target}`);
            }
          } else if (field.kind === 'list') {
            const relation = fieldOf(field.relation);
            if (relation?.kind !== 'object' || !relation.isList) {
              problems.push(`${entityName}.${name}: not a to-many relation`);
            }
          } else {
            const column = fieldOf(field.column);
            if (!column || column.kind === 'object') {
              problems.push(`${entityName}.${name}: no column ${field.column}`);
            }
            if ((PRIVATE_COLUMNS[entity.model] ?? ['deletedAt']).includes(field.column)) {
              problems.push(`${entityName}.${name}: private column ${field.column}`);
            }
          }
        }
      }
      expect(problems).toEqual([]);
    });

    it('structura_date lists every entity, and the fields of one', async () => {
      const all = payloadOf<{ entitati: { entitate: string }[] }>(
        await callTool(app, accessToken, 'structura_date'),
      );
      expect(all.entitati.map((row) => row.entitate)).toEqual([...ENTITY_NAMES]);

      const leave = payloadOf<{ campuri: { camp: string; valori?: string[] }[] }>(
        await callTool(app, accessToken, 'structura_date', { entitate: 'concedii' }),
      );
      const type = leave.campuri.find((field) => field.camp === 'tip');
      expect(type?.valori).not.toContain('MEDICAL');
      expect(type?.valori).toContain('ODIHNA');
    });

    it('interogare reads fields through relations, filtered by day', async () => {
      const payload = payloadOf<TablePayload>(
        await interogare({
          entitate: 'pontaje',
          campuri: [
            'data',
            'minute',
            'nota',
            'persoana.nume',
            'proiect.client.nume',
            'activitate.nume',
          ],
          filtre: [
            { camp: 'data', operator: 'egal', valoare: WORK_DAY },
            { camp: 'activitate.nume', operator: 'egal', valoare: TRACKED_ACTIVITY },
          ],
        }),
      );
      expect(payload.coloane).toEqual([
        'data',
        'minute',
        'nota',
        'persoana.nume',
        'proiect.client.nume',
        'activitate.nume',
      ]);
      expect(payload.randuri).toEqual([
        [
          WORK_DAY,
          480,
          TIMESHEET_NOTE,
          'EmployeeOne',
          FIXTURES.companies.c1.name,
          TRACKED_ACTIVITY,
        ],
      ]);
      expect(payload.total).toBe(1);
    });

    it('interogare compares days as whole days', async () => {
      const onActivity = { camp: 'activitate.nume', operator: 'egal', valoare: TRACKED_ACTIVITY };
      const count = async (operator: string, day: string) =>
        payloadOf<TablePayload>(
          await interogare({
            entitate: 'pontaje',
            campuri: ['id'],
            filtre: [onActivity, { camp: 'data', operator, valoare: day }],
          }),
        ).total;

      expect(await count('mai_mare_sau_egal', WORK_DAY)).toBe(1);
      expect(await count('mai_mic_sau_egal', WORK_DAY)).toBe(1);
      expect(await count('mai_mare', WORK_DAY)).toBe(0);
      expect(await count('mai_mic', WORK_DAY)).toBe(0);
    });

    it('interogare pages and sorts', async () => {
      const first = payloadOf<TablePayload>(
        await interogare({
          entitate: 'activitati',
          campuri: ['nume'],
          ordonare: [{ camp: 'nume', directie: 'desc' }],
          limita: 1,
        }),
      );
      expect(first.randuri).toHaveLength(1);
      expect(first.next_cursor).toBe('1');

      const second = payloadOf<TablePayload>(
        await interogare({
          entitate: 'activitati',
          campuri: ['nume'],
          ordonare: [{ camp: 'nume', directie: 'desc' }],
          limita: 1,
          cursor: first.next_cursor,
        }),
      );
      expect(String(second.randuri[0][0]).localeCompare(String(first.randuri[0][0]))).toBeLessThan(
        0,
      );
    });

    it('interogare refuses private, unknown and relation-only fields', async () => {
      const refused = [
        { entitate: 'persoane', campuri: ['telefon'] },
        { entitate: 'persoane', campuri: ['email'] },
        { entitate: 'utilizatori', campuri: ['email'] },
        { entitate: 'clienti', campuri: ['persoana_contact'] },
        { entitate: 'pontaje', campuri: ['persoana.email'] },
        { entitate: 'pontaje', campuri: ['persoana'] },
        { entitate: 'pontaje', campuri: ['introdus_de.parola'] },
        {
          entitate: 'pontaje',
          filtre: [{ camp: 'persoana.telefon', operator: 'este_gol', valoare: false }],
        },
        { entitate: 'concedii', filtre: [{ camp: 'tip', operator: 'egal', valoare: 'MEDICAL' }] },
        { entitate: 'jurnal_mcp' },
      ];
      for (const args of refused) {
        const result = await interogare(args);
        expect({ args, isError: result.isError }).toEqual({ args, isError: true });
      }
    });

    it('medical leave never shows, not even in totals', async () => {
      const rows = payloadOf<TablePayload>(
        await interogare({
          entitate: 'concedii',
          campuri: ['tip', 'motiv'],
          filtre: [
            { camp: 'persoana_id', operator: 'egal', valoare: FIXTURES.persons.employee1.id },
          ],
        }),
      );
      expect(rows.randuri.map((row) => row[0])).not.toContain('MEDICAL');

      const totals = payloadOf<TablePayload>(
        await agregare({ entitate: 'concedii', grupare: [{ camp: 'tip' }] }),
      );
      expect(totals.randuri.map((row) => row[0])).not.toContain('MEDICAL');
    });

    it('agregare sums per group and per month', async () => {
      const payload = payloadOf<TablePayload>(
        await agregare({
          entitate: 'pontaje',
          filtre: [{ camp: 'activitate.nume', operator: 'egal', valoare: TRACKED_ACTIVITY }],
          grupare: [{ camp: 'persoana.nume' }, { camp: 'data', perioada: 'luna' }],
          calcule: [
            { operatie: 'suma', camp: 'minute' },
            { operatie: 'numar' },
            { operatie: 'max', camp: 'data' },
          ],
        }),
      );
      expect(payload.coloane).toEqual([
        'persoana.nume',
        'data:luna',
        'suma_minute',
        'numar',
        'max_data',
      ]);
      expect(payload.randuri).toEqual([['EmployeeOne', '2026-11', 480, 1, WORK_DAY]]);
    });

    it('agregare refuses sums of text and periods on non-dates', async () => {
      const textSum = await agregare({
        entitate: 'pontaje',
        calcule: [{ operatie: 'suma', camp: 'nota' }],
      });
      const textPeriod = await agregare({
        entitate: 'pontaje',
        grupare: [{ camp: 'nota', perioada: 'luna' }],
      });
      expect(textSum.isError).toBe(true);
      expect(textPeriod.isError).toBe(true);
    });

    it('soft-deleted rows stay out, through relations and under deleted projects', async () => {
      const prisma = getTestPrisma();
      const noticeTitle = 'E2E notice to a deleted account';
      const taskTitle = 'E2E task on a deleted project';
      const person = await prisma.person.create({
        data: { firstName: 'Gone', lastName: 'E2EDeleted', deletedAt: new Date() },
      });
      const user = await prisma.user.create({
        data: {
          email: 'gone.deleted@e2e.test',
          passwordHash: `e2e-unused-hash-${randomBytes(8).toString('hex')}`,
          personId: person.id,
          deletedAt: new Date(),
        },
      });
      await prisma.notification.create({
        data: {
          kind: 'ANNOUNCEMENT',
          source: 'ADMIN',
          title: noticeTitle,
          body: 'E2E',
          userId: user.id,
          createdByUserId: FIXTURES.users.admin.id,
        },
      });
      await prisma.task.create({
        data: {
          title: taskTitle,
          projectId: FIXTURES.projects.deleted.id,
          assigneeUserId: FIXTURES.users.admin.id,
          createdByUserId: FIXTURES.users.admin.id,
        },
      });

      const notice = payloadOf<TablePayload>(
        await interogare({
          entitate: 'notificari',
          campuri: ['titlu', 'destinatar.id', 'destinatar.persoana.nume'],
          filtre: [{ camp: 'titlu', operator: 'egal', valoare: noticeTitle }],
        }),
      );
      expect(notice.randuri).toEqual([[noticeTitle, null, null]]);

      const byDeletedName = payloadOf<TablePayload>(
        await interogare({
          entitate: 'notificari',
          campuri: ['id'],
          filtre: [{ camp: 'destinatar.persoana.nume', operator: 'egal', valoare: 'E2EDeleted' }],
        }),
      );
      expect(byDeletedName.total).toBe(0);

      const tasks = payloadOf<TablePayload>(
        await interogare({
          entitate: 'taskuri',
          campuri: ['titlu'],
          filtre: [{ camp: 'titlu', operator: 'egal', valoare: taskTitle }],
        }),
      );
      expect(tasks.total).toBe(0);
    });

    it('no entity returns a private value, and the newly opened ones are there', async () => {
      // Its own connection: one call per entity would trip the shared rate limit.
      const { accessToken: sweepToken } = await connect();
      const texts: string[] = [];
      for (const entitate of ENTITY_NAMES) {
        const result = await callTool(app, sweepToken, 'interogare', { entitate, limita: 500 });
        expect({ entitate, isError: result.isError }).toEqual({ entitate, isError: undefined });
        texts.push(result.content[0].text);
      }
      const people = await callTool(app, sweepToken, 'interogare', {
        entitate: 'persoane',
        campuri: ['nume', 'utilizator.rol', 'utilizator.activ', 'functie.nume'],
      });
      texts.push(people.content[0].text);

      // `calibrari_progres.ponderi_activitati` is keyed by activity id: data, not a field.
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
      const keys = new Set<string>();
      texts.forEach((text) => collectKeys(JSON.parse(text), keys));
      expect([...keys].filter((key) => !ALLOWED_KEYS.has(key) && !uuid.test(key))).toEqual([]);

      const everything = texts.join('\n');
      for (const secret of Object.values(SECRETS)) {
        expect(everything).not.toContain(secret);
      }
      const users = await getTestPrisma().user.findMany({
        select: { email: true, passwordHash: true },
      });
      for (const user of users) {
        expect(everything).not.toContain(user.email);
        expect(everything).not.toContain(user.passwordHash);
      }
      for (const opened of [TIMESHEET_NOTE, MANUAL_NOTE, COMPANY_EMAIL, COMPANY_PHONE]) {
        expect(everything).toContain(opened);
      }
    });
  });

  describe('admin screen', () => {
    function adminGet(path: string, cookieHeader = adminCookie): request.Test {
      return request(app.getHttpServer()).get(path).set(authHeader(cookieHeader));
    }

    it('setup returns what an admin pastes into Claude', async () => {
      const response = await adminGet('/mcp-admin/setup');
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        connectorUrl: `${PUBLIC_BASE_URL}/mcp`,
        clientId: CLIENT_ID,
      });
    });

    it('is for admins only → 403 for an employee, 401 without a session', async () => {
      for (const path of ['/mcp-admin/setup', '/mcp-admin/connections', '/mcp-admin/calls']) {
        expect((await adminGet(path, employeeCookie)).status).toBe(403);
        expect((await request(app.getHttpServer()).get(path)).status).toBe(401);
      }
      const revoke = await request(app.getHttpServer())
        .post('/mcp-admin/connections/any-id/revoke')
        .set(authHeader(employeeCookie));
      expect(revoke.status).toBe(403);
    });

    it('an access token does not open the admin screen → 401', async () => {
      const { accessToken } = await connect();
      const response = await request(app.getHttpServer())
        .get('/mcp-admin/connections')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(response.status).toBe(401);
    });

    it('switched off → 404', async () => {
      delete process.env.MCP_PUBLIC_BASE_URL;
      try {
        expect((await adminGet('/mcp-admin/setup')).status).toBe(404);
        expect((await adminGet('/mcp-admin/connections')).status).toBe(404);
      } finally {
        process.env.MCP_PUBLIC_BASE_URL = PUBLIC_BASE_URL;
      }
    });

    it('lists the working connections and leaves out the revoked ones', async () => {
      const kept = await connect();
      const dropped = await connect();
      const keptGrant = await grantOf(kept.accessToken);
      const droppedGrant = await grantOf(dropped.accessToken);
      await request(app.getHttpServer())
        .post('/oauth/revoke')
        .type('form')
        .send({ token: dropped.refreshToken });

      const response = await adminGet('/mcp-admin/connections');
      expect(response.status).toBe(200);
      const connections = response.body as { id: string; personName: string; clientId: string }[];
      const ids = connections.map((connection) => connection.id);
      expect(ids).toContain(keptGrant.id);
      expect(ids).not.toContain(droppedGrant.id);
      expect(connections.find((connection) => connection.id === keptGrant.id)).toMatchObject({
        personName: 'Admin E2E',
        clientId: CLIENT_ID,
      });
      // Nothing that could be used to connect leaves the API.
      expect(JSON.stringify(response.body)).not.toContain(kept.accessToken);
      expect(JSON.stringify(response.body)).not.toContain('tokenHash');
    });

    it('revoking from the admin screen cuts both tokens', async () => {
      const { accessToken, refreshToken } = await connect();
      const grant = await grantOf(accessToken);

      const revoked = await request(app.getHttpServer())
        .post(`/mcp-admin/connections/${grant.id}/revoke`)
        .set(authHeader(adminCookie));
      expect(revoked.status).toBe(204);

      expect((await rpc(app, accessToken, 'tools/list')).status).toBe(401);
      expect((await refresh(app, refreshToken)).status).toBe(400);
    });

    it('revoking an unknown connection → 404', async () => {
      const response = await request(app.getHttpServer())
        .post('/mcp-admin/connections/no-such-connection/revoke')
        .set(authHeader(adminCookie));
      expect(response.status).toBe(404);
    });

    it('the call log is paged, newest first', async () => {
      const { accessToken } = await connect();
      await getTestPrisma().mcpCallLog.deleteMany();
      await callTool(app, accessToken, 'activitati');
      await callTool(app, accessToken, 'ansamble_proiect', { cod: 'NO-SUCH-CODE' });
      await callTool(app, accessToken, 'lista_proiecte', { status: 'FINALIZAT' });

      const first = await adminGet('/mcp-admin/calls?page=1&pageSize=2');
      expect(first.status).toBe(200);
      expect(first.body.meta).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 });
      expect(first.body.data).toEqual([
        expect.objectContaining({
          tool: 'lista_proiecte',
          outcome: 'OK',
          personName: 'Admin E2E',
          arguments: '{"status":"FINALIZAT"}',
          rowCount: 0,
        }),
        expect.objectContaining({ tool: 'ansamble_proiect', outcome: 'INVALID_INPUT' }),
      ]);

      const second = await adminGet('/mcp-admin/calls?page=2&pageSize=2');
      expect(second.body.data).toEqual([
        expect.objectContaining({ tool: 'activitati', outcome: 'OK' }),
      ]);
    });

    it('deleting a call hides it from the log but keeps the row', async () => {
      const { accessToken } = await connect();
      const prisma = getTestPrisma();
      await prisma.mcpCallLog.deleteMany();
      await callTool(app, accessToken, 'activitati');
      await callTool(app, accessToken, 'lista_proiecte');
      const hidden = await prisma.mcpCallLog.findFirstOrThrow({ where: { tool: 'activitati' } });

      const deleted = await request(app.getHttpServer())
        .delete(`/mcp-admin/calls/${hidden.id}`)
        .set(authHeader(adminCookie));
      expect(deleted.status).toBe(204);

      const list = await adminGet('/mcp-admin/calls?page=1&pageSize=10');
      expect(list.body.meta.total).toBe(1);
      expect((list.body.data as { tool: string }[]).map((row) => row.tool)).toEqual([
        'lista_proiecte',
      ]);

      // Still in the database, with who hid it and when.
      const row = await prisma.mcpCallLog.findUniqueOrThrow({ where: { id: hidden.id } });
      expect(row.deletedAt).not.toBeNull();
      expect(row.deletedById).toBe(FIXTURES.users.admin.id);
      expect(row.tool).toBe('activitati');
    });

    it('deleting an unknown or already deleted call → 404', async () => {
      const { accessToken } = await connect();
      const prisma = getTestPrisma();
      await prisma.mcpCallLog.deleteMany();
      await callTool(app, accessToken, 'activitati');
      const call = await prisma.mcpCallLog.findFirstOrThrow();
      const remove = (id: string) =>
        request(app.getHttpServer()).delete(`/mcp-admin/calls/${id}`).set(authHeader(adminCookie));

      expect((await remove('no-such-call')).status).toBe(404);
      expect((await remove(call.id)).status).toBe(204);
      expect((await remove(call.id)).status).toBe(404);
    });

    it('deleting a call is for admins only → 403 for an employee', async () => {
      const { accessToken } = await connect();
      const prisma = getTestPrisma();
      await prisma.mcpCallLog.deleteMany();
      await callTool(app, accessToken, 'activitati');
      const call = await prisma.mcpCallLog.findFirstOrThrow();

      const response = await request(app.getHttpServer())
        .delete(`/mcp-admin/calls/${call.id}`)
        .set(authHeader(employeeCookie));

      expect(response.status).toBe(403);
      expect(
        (await prisma.mcpCallLog.findUniqueOrThrow({ where: { id: call.id } })).deletedAt,
      ).toBe(null);
    });

    describe('read as sessions', () => {
      const admin = FIXTURES.users.admin.id;
      const employee = FIXTURES.users.employee1.id;
      const at = (time: string) => new Date(`2026-11-03T${time}.000Z`);

      /**
       * Four sessions: the admin three times in a row, someone else once, the
       * admin again, and the admin once more after a pause of almost an hour.
       */
      async function seedCalls(): Promise<void> {
        const prisma = getTestPrisma();
        await prisma.mcpCallLog.deleteMany();
        const call = (id: string, userId: string, time: string, tool = 'activitati') => ({
          id,
          userId,
          tool,
          arguments: {},
          outcome: 'OK' as const,
          rowCount: 1,
          durationMs: 5,
          createdAt: at(time),
        });
        await prisma.mcpCallLog.createMany({
          data: [
            call('a1', admin, '10:00:00'),
            call('a2', admin, '10:00:05'),
            call('a3', admin, '10:00:10', 'pontaj'),
            call('b1', employee, '10:01:00'),
            call('c1', admin, '10:02:00'),
            call('d1', admin, '11:00:00'),
            call('d2', admin, '11:00:30', 'lista_proiecte'),
          ],
        });
      }

      const sessionsOf = (body: { data: { callCount: number; lastCall: { id: string } }[] }) =>
        body.data.map((session) => [session.lastCall.id, session.callCount]);

      it('lists the latest call of each session, newest first', async () => {
        await seedCalls();

        const response = await adminGet('/mcp-admin/call-sessions?page=1&pageSize=10');

        expect(response.status).toBe(200);
        expect(response.body.meta).toEqual({ page: 1, pageSize: 10, total: 4, totalPages: 1 });
        expect(sessionsOf(response.body)).toEqual([
          ['d2', 2],
          ['c1', 1],
          ['b1', 1],
          ['a3', 3],
        ]);
        expect(response.body.data[3]).toEqual({
          userId: admin,
          startedAt: at('10:00:00').toISOString(),
          endedAt: at('10:00:10').toISOString(),
          callCount: 3,
          lastCall: expect.objectContaining({ id: 'a3', personName: 'Admin E2E', tool: 'pontaj' }),
        });
      });

      it('pages the sessions', async () => {
        await seedCalls();

        const second = await adminGet('/mcp-admin/call-sessions?page=2&pageSize=3');

        expect(second.body.meta).toEqual({ page: 2, pageSize: 3, total: 4, totalPages: 2 });
        expect(sessionsOf(second.body)).toEqual([['a3', 3]]);
      });

      it('opening a session returns only its calls', async () => {
        await seedCalls();
        const sessions = await adminGet('/mcp-admin/call-sessions?page=1&pageSize=10');
        const first = sessions.body.data[3] as {
          userId: string;
          startedAt: string;
          endedAt: string;
        };

        const calls = await adminGet(
          `/mcp-admin/calls?userId=${first.userId}&from=${first.startedAt}&to=${first.endedAt}&pageSize=50`,
        );

        expect(calls.body.meta.total).toBe(3);
        expect((calls.body.data as { id: string }[]).map((row) => row.id)).toEqual([
          'a3',
          'a2',
          'a1',
        ]);
      });

      it('deleting the call between two sessions of one person joins them', async () => {
        await seedCalls();

        await request(app.getHttpServer())
          .delete('/mcp-admin/calls/b1')
          .set(authHeader(adminCookie));
        const response = await adminGet('/mcp-admin/call-sessions?page=1&pageSize=10');

        expect(sessionsOf(response.body)).toEqual([
          ['d2', 2],
          ['c1', 4],
        ]);
      });

      it('a moment that is not a date → 400', async () => {
        const response = await adminGet('/mcp-admin/calls?from=yesterday');
        expect(response.status).toBe(400);
      });

      it('is for admins only → 403 for an employee', async () => {
        const response = await adminGet('/mcp-admin/call-sessions', employeeCookie);
        expect(response.status).toBe(403);
      });
    });
  });

  describe('audit and revocation', () => {
    it('every call is logged, refused ones included', async () => {
      const { accessToken } = await connect();
      const prisma = getTestPrisma();
      await prisma.mcpCallLog.deleteMany();

      await callTool(app, accessToken, 'activitati');
      await callTool(app, accessToken, 'ansamble_proiect', { cod: 'NO-SUCH-CODE' });
      // Wrong type: refused before any query, and still on record.
      await callTool(app, accessToken, 'pontaj', { de_la: 20261101, pana_la: '2026-11-30' });
      const unknown = await callTool(app, accessToken, 'sterge_proiect', { cod: 'X' });
      expect(unknown.isError).toBe(true);

      const rows = await prisma.mcpCallLog.findMany({ orderBy: { createdAt: 'asc' } });
      expect(rows.map((row) => [row.tool, row.outcome])).toEqual([
        ['activitati', 'OK'],
        ['ansamble_proiect', 'INVALID_INPUT'],
        ['pontaj', 'INVALID_INPUT'],
        ['sterge_proiect', 'INVALID_INPUT'],
      ]);
      expect(rows.every((row) => row.userId === FIXTURES.users.admin.id)).toBe(true);
      expect(rows.every((row) => row.grantId !== null)).toBe(true);
      expect(rows[0].rowCount).toBeGreaterThan(0);
      expect(rows[1].arguments).toEqual({ cod: 'NO-SUCH-CODE' });
      expect(rows[1].rowCount).toBeNull();
    });

    it('a revoked connection is refused → 401', async () => {
      const { accessToken, refreshToken } = await connect();
      expect((await rpc(app, accessToken, 'tools/list')).status).toBe(200);

      await request(app.getHttpServer())
        .post('/oauth/revoke')
        .type('form')
        .send({ token: refreshToken });

      expect((await rpc(app, accessToken, 'tools/list')).status).toBe(401);
    });

    it('a deactivated admin loses access at once → 401', async () => {
      const { accessToken } = await connect();
      const prisma = getTestPrisma();
      const userId = FIXTURES.users.admin.id;
      const cache = app.get(AuthUserCache);

      await prisma.user.update({ where: { id: userId }, data: { isActive: false } });
      cache.invalidate(userId);
      try {
        expect((await rpc(app, accessToken, 'tools/list')).status).toBe(401);
      } finally {
        await prisma.user.update({ where: { id: userId }, data: { isActive: true } });
        cache.invalidate(userId);
      }
    });

    it('an admin demoted to employee loses access → 401', async () => {
      const { accessToken } = await connect();
      const prisma = getTestPrisma();
      const userId = FIXTURES.users.admin.id;
      const cache = app.get(AuthUserCache);

      await prisma.user.update({ where: { id: userId }, data: { role: 'EMPLOYEE' } });
      cache.invalidate(userId);
      try {
        expect((await rpc(app, accessToken, 'tools/list')).status).toBe(401);
      } finally {
        await prisma.user.update({ where: { id: userId }, data: { role: 'ADMIN' } });
        cache.invalidate(userId);
      }
    });

    describe('when an admin stops being one', () => {
      const userId = FIXTURES.users.employee2.id;

      /** A second admin with a live connection; nobody may change their own role. */
      async function secondAdminWithConnection(): Promise<string> {
        const prisma = getTestPrisma();
        await prisma.user.update({ where: { id: userId }, data: { role: 'ADMIN' } });
        app.get(AuthUserCache).invalidate(userId);
        const grant = await prisma.oauthGrant.create({
          data: {
            userId,
            clientId: CLIENT_ID,
            resource: `${PUBLIC_BASE_URL}/mcp`,
            scope: 'fabxpert:read',
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });
        return grant.id;
      }

      async function listedConnectionIds(): Promise<string[]> {
        const response = await request(app.getHttpServer())
          .get('/mcp-admin/connections')
          .set(authHeader(adminCookie));
        return (response.body as { id: string }[]).map((connection) => connection.id);
      }

      afterEach(async () => {
        const prisma = getTestPrisma();
        await prisma.oauthGrant.deleteMany({ where: { userId } });
        await prisma.user.update({
          where: { id: userId },
          data: { role: 'EMPLOYEE', isActive: true, isOfficeUser: false, deletedAt: null },
        });
        app.get(AuthUserCache).invalidate(userId);
      });

      it.each([
        ['demoted', { role: 'EMPLOYEE' }],
        ['deactivated', { isActive: false }],
      ])('%s → their connection is revoked', async (_change, body) => {
        const grantId = await secondAdminWithConnection();
        expect(await listedConnectionIds()).toContain(grantId);

        const response = await request(app.getHttpServer())
          .patch(`/users/${userId}`)
          .set(authHeader(adminCookie))
          .send(body);
        expect(response.status).toBe(200);

        const grant = await getTestPrisma().oauthGrant.findUnique({ where: { id: grantId } });
        expect(grant?.revokedAt).not.toBeNull();
        expect(await listedConnectionIds()).not.toContain(grantId);
      });

      it('deleted → their connection is revoked', async () => {
        const grantId = await secondAdminWithConnection();

        const response = await request(app.getHttpServer())
          .delete(`/users/${userId}`)
          .set(authHeader(adminCookie));
        expect(response.status).toBeLessThan(300);

        const grant = await getTestPrisma().oauthGrant.findUnique({ where: { id: grantId } });
        expect(grant?.revokedAt).not.toBeNull();
      });

      it('an edit that keeps them an active admin leaves the connection alone', async () => {
        const grantId = await secondAdminWithConnection();

        const response = await request(app.getHttpServer())
          .patch(`/users/${userId}`)
          .set(authHeader(adminCookie))
          .send({ restrictedProjects: false });
        expect(response.status).toBe(200);

        const grant = await getTestPrisma().oauthGrant.findUnique({ where: { id: grantId } });
        expect(grant?.revokedAt).toBeNull();
      });
    });
  });
});
