# Read-only MCP server for Claude — implementation guide

Status: **implemented 2026-12-07, not yet deployed or connected to Claude**. Written 2026-12-07.

**As built — where the code differs from the steps below.** The code is the reference;
these are the deliberate differences:

- **Tools (7.5).** The service uses the SDK's low-level `Server` and handles `tools/list`
  and `tools/call` itself, instead of `McpServer.registerTool`. `McpServer` validates the
  arguments and answers before our code runs, so a call with malformed arguments or an
  unknown tool name would never reach `mcp_call_logs`. Now every call is logged; those two
  cases are logged as `INVALID_INPUT`. Each tool's zod schema is turned into the
  `inputSchema` with `z.toJSONSchema`.
- **User guide (2026-12-30).** A ninth tool, `ghid`, answers "how do I…?" questions from
  `apps/api/src/assets/guide/*.md`, one file per chapter; it reads no data. Without
  arguments it returns the table of contents, with `capitole` the full text. To add an
  answer, add a `## Question` to the right file and deploy. The server also sends
  `instructions` that point Claude to it. Chapters `arhitectura` and
  `cereri-de-functionalitati` tell Claude how to turn a client's need into a request the
  developer can paste into a coding assistant; keep the first in step with the code.
- **Tool results (7.5).** JSON text only, no `structuredContent`: without an output schema
  the second copy only doubled the size of every answer.
- **Logged arguments.** Stored as sent; replaced by `{ "truncated": true }` when their JSON
  is longer than 20 000 characters (2000 until 2026-12-22, too little for the filter lists
  of `interogare` and `agregare`).
- **Revoke confirmation (9.4).** Asked inline in the row ("Da" / "Nu"), like the lookup
  tabs; the web app does not use `window.confirm`.
- **Refresh retries (6.4).** A refresh token presented again within 60 seconds of its
  first use gets a new pair instead of revoking the connection
  (`REFRESH_TOKEN_REUSE_GRACE_MS`): a client repeating a request whose answer was lost
  must not disconnect the user. After that minute, reuse still revokes the grant.
- **Losing admin rights.** `UserService` revokes a user's connections, in the same
  transaction, when the account is deactivated, deleted or stops being an admin
  (`revoke-user-grants.util.ts`). Without this the connection stayed listed and came
  back if the role was restored.
- **Setup help (9.4).** The Claude tab has an info button that opens the steps for
  adding the connector in Claude.
- **Deleting call-log rows.** An admin can hide a row of "Jurnal apeluri"
  (`DELETE /mcp-admin/calls/:id`). It is a soft delete: the row stays in
  `mcp_call_logs` with `deletedAt` and `deletedById`, and only the list and its total
  leave it out. The button sits in an "Acțiuni" column that is hidden until turned on
  from the table's column menu. Migration `20261207180000_mcp_call_log_soft_delete`.
- **Call log read as sessions (8.1, 9.3).** "Jurnal apeluri" keeps its columns but shows
  one line per session: the calls one person made in a row. Someone else's call starts
  a new session, and so does a pause of more than 30 minutes
  (`CALL_SESSION_MAX_PAUSE_MINUTES`). `GET /mcp-admin/call-sessions` returns, newest
  first, each session's latest call with `startedAt`, `endedAt` and `callCount`; the
  sessions are worked out in SQL over the calls that are not deleted. The arrow on a
  line loads the session's other calls
  (`GET /mcp-admin/calls?userId=&from=&to=`, instants, both included) and lists them
  as ordinary rows under the same columns, 100 at a time. Deleting the only call
  between two sessions of the same person joins them. The "Acțiuni" column is again
  in the table's own column menu.
- **Call log order (8.1).** `createdAt` then `id`, both descending, so pages never repeat
  or skip a row.
- **Tests (10).** The spec has more cases than the 32 listed (a refresh token used as an
  access token, a demoted admin, an OAuth token on the admin API, paging of the call
  log). The rate limit has no e2e test.
- **Fifth tool, `concedii` (added 2026-12-15).** Maria asked for leave requests, reason
  included, which lifts the `LeaveRequest` and "leave reasons" bans of 2.3. Contract in
  2.5. Requests of soft-deleted people and soft-deleted requests are left out; the
  reviewer and review time are not returned. The range check is shared with `pontaj`
  (`parseDayRange`).
- **All data, through three generic tools (added 2026-12-22).** The customer asked for
  every piece of data except employees' phones. Maria decided what stays out. Contract in
  2.5, rules in 2.3. The tools are `structura_date`, `interogare` and `agregare`. They read
  any entity of `apps/api/src/mcp/mcp-catalog.ts`, the single whitelist, through
  `McpQueryService`. Every Prisma argument is built from catalog entries, never from
  caller text, so a field the catalog does not name cannot be selected, filtered,
  sorted or grouped on. There is no raw SQL. Two existing tools changed too:
  `concedii` leaves medical leave out, and `pontaj` gained a `nota` column (Q3
  reversed).
- **"`typecheck` passes".** `pnpm --filter @fabxpert/api typecheck` already reported 8
  errors in four unrelated test files before this work
  (`pinned-projects-summary`, `project-availability-stream`, `project-role-visibility`,
  `timesheet-stream`). The check that applies is "no new errors".

This document is a step-by-step build guide. It is written so that an AI model (or a
developer) with no prior context on this conversation can implement the feature. Follow
the phases in order. Each phase ends with a **Check** — do not start the next phase until
the check passes.

---

## 0. Rules for whoever implements this

1. **Read before you write.** Every phase names existing files to read first. Copy their
   style (imports, naming, error messages).
2. **Code is English, UI text is Romanian** (see `.claude/skills/english-codebase/SKILL.md`).
   The one deliberate exception is the MCP wire contract in section 2.4.
3. **Never return a whole Prisma row or an existing DTO from an MCP tool.** Every tool
   builds its output field by field from an explicit `select`. This is the privacy
   guarantee of the feature.
4. **No tool may write, update or delete business data.** The only writes this feature
   makes are to its own tables (`oauth_*`, `mcp_call_logs`). One existing side effect is
   accepted and is not yours to fix: `loadProjectProgress` stores a row in
   `progress_calibrations` the first time it runs on a database where that table is empty
   (it is the app's own cache of the progress formula).
5. Git: do not commit or push unless the user asks. Never run `git stash`. Never
   `git add -A` — stage files by explicit path (an unrelated untracked migration folder
   would otherwise ship to production).
6. The database in `.env` is the shared **dev** database. Do not run
   `prisma migrate dev` or `prisma migrate reset` (see Phase 1 for the safe procedure).
7. Stop the API dev server before running `pnpm --filter @fabxpert/api test:e2e` — both
   share a 15-connection pooler and the tests fail with `EMAXCONNSESSION` otherwise.
8. If something in this guide contradicts the code you find, **the code wins**: stop and
   report the mismatch instead of guessing.
9. Do not add features that are not in this guide (no dynamic client registration, no
   employee access, no extra tools).

---

## 1. What we are building

The customer wants to connect FabXpert to Claude (claude.ai / Claude Desktop) as a
"custom connector", so they can ask Claude questions about production data.

```
Claude  ──HTTPS──▶  https://fabxpert-web.vercel.app/mcp        (Vercel, Next.js rewrite)
                          │
                          ▼
                    NestJS API on Railway  ──▶  Postgres
```

- **Protocol:** MCP over Streamable HTTP, stateless, JSON responses (no SSE stream).
- **Auth:** OAuth 2.1 authorization-code flow with PKCE, using existing FabXpert accounts.
- **Access:** read-only. Four tools.
- **Audit:** every tool call is logged (who, which tool, arguments, when).
- **Revocation:** an admin can revoke any connection from the Admin page.

### 1.1 The OAuth flow, end to end

1. The user adds the connector in Claude with the URL `…/mcp` and our client ID.
2. Claude calls `POST /mcp` without a token. We answer `401` with a
   `WWW-Authenticate` header pointing at our metadata.
3. Claude reads `/.well-known/oauth-protected-resource/mcp`, then
   `/.well-known/oauth-authorization-server`.
4. Claude opens the browser at our **authorization endpoint**, a Next.js page:
   `/oauth/authorize?response_type=code&client_id=…&redirect_uri=…&code_challenge=…&code_challenge_method=S256&state=…&scope=…&resource=…`
5. The page makes sure the user is logged in as an ADMIN (the normal session cookie),
   shows a consent screen, and on "Permite" calls the API. The API returns a URL
   `redirect_uri?code=…&state=…` and the page navigates to it.
6. Claude calls `POST /oauth/token` with the code and the PKCE verifier. We return an
   access token (1 hour) and a refresh token (30 days, rotated on every use).
7. Claude calls `POST /mcp` with `Authorization: Bearer <access token>`.

---

## 2. Decisions

### 2.1 Fixed decisions

| Topic | Decision |
|---|---|
| Where the server runs | Inside the existing NestJS API (`apps/api`), new module `src/mcp/`. |
| Public URL | The web app's origin + `/mcp`, forwarded by a Next.js rewrite. |
| Transport | Streamable HTTP, **stateless**: a new MCP server object per request, `enableJsonResponse: true`. `GET /mcp` and `DELETE /mcp` answer `405`. |
| OAuth client | **One pre-registered public client** (no client secret, PKCE required). No dynamic client registration endpoint. |
| Redirect URIs | Exact-match allowlist. Default: `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback`. |
| Tokens | Opaque random strings. Only their SHA-256 hash is stored. Not JWTs. |
| Token lifetimes | Authorization code 5 min, access token 1 h, refresh token 30 days (rotated). |
| Scope | One scope, `fabxpert:read`. `offline_access` is also advertised so Claude asks for a refresh token. |
| Who may connect | `ADMIN` accounts only. |
| Feature switch | If `MCP_PUBLIC_BASE_URL` is not set, the feature does not exist: the public endpoints (`/mcp`, `/.well-known/*`, `/oauth/token`, `/oauth/revoke`) answer `404`. The cookie-protected ones (`/oauth/authorize/*`, `/mcp-admin/*`) still answer `401`/`403` first to a caller who is not a logged-in admin, and `404` to one who is. Deploying the code does not enable anything. |
| Audit rule | No data leaves without a log row: the log row is written **before** the tool result is returned; if writing it fails, the tool returns an error. |

### 2.2 Product decisions (answered 2026-12-07) and the one still open

| # | Question | Decision |
|---|---|---|
| Q1 | Only admins, or employees too? | **Admins only.** |
| Q2 | "Date on which the piece was ticked" — work day or entry time? | **The work day**: `Timesheet.workDate`. For manual ticks, which have no work day, the day of `AssemblyManualProgress.updatedAt`. |
| Q3 | Include the free-text timesheet note? | ~~No.~~ **Yes, since 2026-12-22**: the customer asked for all data and Maria agreed. `pontaj` has a `nota` column and `pontaje.nota` is in the catalog. |
| Q4 | "No calculations", but they ask for progress %. | **Yes, return it**: the same percentage the app shows — `loadProjectProgress`, rounded **down** to a whole number (the app's `formatProjectProgress` uses `Math.floor`). |

**Still open — Q5, log retention.** How long `mcp_call_logs` rows are kept, and who may
see them, has not been decided. Until it is: keep every row (no cleanup job) and show the
log to admins only. Do not build a retention mechanism; when the answer comes it is a
separate, small change (a scheduled delete of rows older than the agreed age).

**Answered 2026-12-22 — Q6 no longer applies.** The customer now wants all data, overtime
settlements, balances and corrections included (`decontari_ore_suplimentare`,
`corectii_sold_ore`, `corectii_ore_weekend`). What follows is the earlier text, kept for
the record.

**Formerly open — Q6, what "no paid overtime" means.** The customer asked that paid overtime
must not be exposed. To be confirmed with them:

1. *Is our reading right?* The guide assumes it means the **settlement** data — what was
   paid, each person's balance, the corrections (`Overtime*` tables) — and that the
   `pontaj` tool still returns **every hour logged**, including hours beyond the daily
   norm and weekend hours. Leaving those hours out would make hours per project (and
   everything derived from them) wrong, and it cannot be done cleanly anyway: a timesheet
   row is not marked as overtime; overtime only exists as a day's total against the
   person's norm.
2. *Is it acceptable that overtime worked can still be inferred?* A person with 11 hours
   logged in a day is visible, even though what they were paid is not.
3. *Do they expect Claude to answer "how much overtime does X have"?* It cannot: the
   per-person norm, what was already paid and the manual corrections are not exposed.

Until answered: implement the reading in point 1 (as the guide already does). Proposed
but **not decided**, so do not add it yet: a sentence in the `pontaj` tool description
telling Claude the data holds no paid-overtime or balance information and that it must
not compute balances from it.

### 2.3 Data that must never appear in any tool output

Decided by Maria on 2026-12-22, when the customer asked for everything except employees'
phones. Everything else is readable through the generic tools.

- **Credentials and security data:** `User.passwordHash`, `User.sessionsValidFrom`,
  `PushSubscription` (keys and user agent), every `Oauth*` model, `McpCallLog`.
- **Contact details of people:** `Person.phone`, `Person.email`, `User.email`,
  `Company.contactPerson`, `Company.contactPersonPhone`. A company's own `phone` and
  `email` are readable.
- **Medical leave:** `LeaveRequest` rows of type `MEDICAL` do not appear at all: not
  their type, dates or reason, and not in counts. `concedii` and the `concedii` entity
  filter them out, and `MEDICAL` is not a value `tip` accepts.
- **Soft-deleted rows** and `deletedAt` itself stay out, as in the app. This holds through
  relations too: a soft-deleted row reached by a dotted field reads as `null` and never
  matches a filter. Rows under a deleted project (its assemblies, ticks and tasks) stay
  out like the project.

These rules are enforced in one place: an entry is either in `mcp-catalog.ts` or it is
unreachable. The e2e spec checks the catalog against the Prisma schema and a list of
private columns and models, then reads every entity and looks for the private values.
Before 2026-12-22 this list also banned salaries (there are none in the schema), paid
overtime, `Company` fields other than the name, `Timesheet.notes`, `AccountingExport`,
`AccountingPresence` and some `Project` columns.

### 2.4 The wire contract is Romanian (deliberate exception)

Tool names, tool parameter names, tool descriptions and the JSON keys of tool results are
**Romanian**, because the customer specified them and they are read by the user through
Claude. They live only in `apps/api/src/mcp/mcp-tools.service.ts`,
`apps/api/src/mcp/mcp-data.service.ts`, `apps/api/src/mcp/mcp-query.service.ts` (operators,
messages, result keys) and `apps/api/src/mcp/mcp-catalog.ts` (entity and field names,
descriptions) as string literals / object keys. Everything else
(file names, classes, functions, variables, DB) is English.

### 2.5 Tool contract

All dates are `YYYY-MM-DD`. Lists are paginated: when more rows exist the result has
`"next_cursor": "<string>"`; pass it back as the `cursor` argument. When there are no more
rows `next_cursor` is `null`.

**`lista_proiecte(status?, cursor?)`** — `status` is one of `IN_PREGATIRE`,
`IN_PRODUCTIE`, `FINALIZAT`, `SUSPENDAT`. Page size 100. Order: `code` ascending.

```json
{
  "proiecte": [
    {
      "cod": "P-2026-014",
      "nume": "Hala Brasov",
      "denumire_lucrare": "Structura hala productie",
      "client": "Metal Construct SRL",
      "finisaj": "RAL 7016",
      "status": "IN_PRODUCTIE",
      "data_start": "2026-10-01",
      "termen": "2026-12-20",
      "greutate_kg": 18450.5,
      "gata_de_executie": true,
      "progres_procent": 42,
      "nr_ansamble": 310,
      "ansamble_fara_greutate": 3
    }
  ],
  "next_cursor": null
}
```

`progres_procent` is a whole number 0–100, or `null` when the app has no progress for the
project (no assembly list, or nothing to measure it against). Nullable:
`denumire_lucrare`, `finisaj`, `data_start`, `termen`, `greutate_kg`.

**`ansamble_proiect(cod, cursor?)`** — `cod` is the project code. Page size 100
assemblies. Order: `position`, then `name`.

```json
{
  "proiect": { "cod": "P-2026-014", "nume": "Hala Brasov" },
  "activitati_urmarite": [
    { "id": "…", "nume": "Asamblare" },
    { "id": "…", "nume": "Sudare" },
    { "id": "…", "nume": "Vopsire" }
  ],
  "ansamble": [
    {
      "marca": "GBAL/25",
      "cantitate": 7,
      "profil": "CFCHS48.3*3.6",
      "lungime_mm": 2981.6,
      "greutate_buc_kg": 12.4,
      "activitati": [
        {
          "activitate_id": "…",
          "activitate": "Sudare",
          "cantitate_facuta": 5,
          "din_care_manual": 2,
          "bifari": [
            { "data": "2026-11-03", "cantitate": 3, "sursa": "pontaj" },
            { "data": "2026-11-10", "cantitate": 2, "sursa": "manual" }
          ]
        }
      ]
    }
  ],
  "next_cursor": null
}
```

- `activitati_urmarite` = activities with `tracksAssemblies = true`, `isActive = true`,
  not soft-deleted, **minus** the ones switched off on this project
  (`ProjectUntrackedActivity`). The activity names are not hardcoded: they are renamed at
  runtime.
- An assembly's `activitati` array only lists tracked activities with at least one piece
  done. A tracked activity that is missing from the array means zero pieces done.
- `bifari` are grouped per day: several timesheets on the same day for the same assembly
  and activity are summed into one entry.

**`pontaj(de_la, pana_la, cursor?)`** — both dates inclusive, `YYYY-MM-DD`,
`de_la <= pana_la`, at most 92 days apart. Page size 300. Order: work date, then creation
time, then id. Compact format (column names once, rows as arrays) to keep the response
small:

```json
{
  "coloane": ["data", "persoana", "activitate", "cod_proiect", "minute", "nota"],
  "randuri": [
    ["2026-11-03", "Popescu Ion", "Sudare", "P-2026-014", 480, "Am terminat grinzile"]
  ],
  "next_cursor": "300"
}
```

`persoana` is `formatPersonName` (family name first). `activitate` is `null` when the
timesheet has no activity. `nota` is the free text of the timesheet, or `null` (Q3,
reversed on 2026-12-22).

**`concedii(de_la, pana_la, status?, cursor?)`** — leave requests overlapping the
interval, both dates inclusive, at most 366 days apart. `status` is one of
`IN_ASTEPTARE`, `APROBAT`, `RESPINS`; without it, all of them. Page size 300. Order:
start date, then creation time, then id. Same compact format as `pontaj`:

```json
{
  "coloane": ["persoana", "tip", "status", "de_la", "pana_la", "zile_lucratoare", "minute", "motiv"],
  "randuri": [
    ["Popescu Ion", "ODIHNA", "APROBAT", "2026-11-09", "2026-11-13", 5, null, "Concediu de odihnă"]
  ],
  "next_cursor": null
}
```

`tip` is `ODIHNA`, `NEPLATIT`, `RECUPERARE` or `BLOOD_DONATION`. Medical leave is left
out entirely (2.3).
`zile_lucratoare` is `countInclusiveLeaveDays` (weekends and public holidays left out),
the number the app shows, or `null` for a `RECUPERARE` taken in hours. `minute` is set
only for that case (one day); otherwise `null`, meaning whole days. `motiv` is the free text of the request, or
`null`.

**`structura_date(entitate?)`**: without an argument, every entity with its description
and field names. With `entitate`, each field with `tip` (`text`, `numar_intreg`, `numar`,
`da_nu`, `valoare_din_lista` with `valori`, `zi (AAAA-LL-ZZ)`, `moment (ISO-8601, UTC)`,
`json`, `relatie` with the target `entitate`, or `lista`) and `descriere`.

**`interogare(entitate, campuri?, filtre?, ordonare?, limita?, cursor?)`**: rows of one
entity. `campuri` defaults to every field except relations. A relation's fields are
named with a dot (`persoana.nume`, `proiect.client.nume`), at most three relations deep.
A `lista` field (such as `proiecte.functii_vizibile`) comes back as an array. `filtre` is
a list of `{camp, operator, valoare}` joined by AND. The operators are `egal`,
`diferit`, `mai_mic`, `mai_mic_sau_egal`, `mai_mare`, `mai_mare_sau_egal`, `in`, `nu_in`,
`contine` (case-insensitive), `incepe_cu` and `este_gol`, each allowed only on the kinds
it fits. A day value means the whole day; timestamps also accept an exact ISO moment and
read days in Romanian time. `ordonare` comes before the entity's unique columns, which
make paging stable. `limita` is 1–500, default 200. `total` counts every row that passes
the filters.

```json
{
  "entitate": "pontaje",
  "coloane": ["data", "minute", "persoana.nume", "proiect.cod"],
  "randuri": [["2026-11-03", 480, "Popescu", "P-2026-014"]],
  "total": 1,
  "next_cursor": null
}
```

**`agregare(entitate, filtre?, grupare?, calcule?)`**: totals per group, worked out in
memory over at most 50 000 rows (`AGGREGATE_MAX_ROWS`) and 5 000 groups. More than that
asks the caller to narrow the filters. `grupare` is a list of `{camp, perioada?}`;
`perioada` (`zi`, `luna`, `an`) applies to date fields. `calcule` is a list of
`{operatie, camp?}`: `numar` (rows, or non-null values of `camp`), `suma`, `medie`,
`min`, `max`. Sums and averages apply to numbers; min and max apply to numbers or dates.
The default is a single `numar`. Groups are sorted by their keys, nulls last.

```json
{
  "entitate": "pontaje",
  "coloane": ["persoana.nume", "data:luna", "suma_minute"],
  "randuri": [["Popescu", "2026-11", 9600]],
  "randuri_analizate": 20
}
```

**`activitati()`**: no arguments, no pagination. Not soft-deleted activities, inactive
ones included. Order: name.

```json
{
  "activitati": [
    { "id": "…", "nume": "Sudare", "culoare": "#E4572E", "se_bifeaza_pe_ansamble": true, "activa": true }
  ]
}
```

---

## 3. Repository facts you need

- Monorepo, pnpm + turbo. Workspaces: `apps/api` (NestJS 10, Express 4, Prisma 5,
  CommonJS, TypeScript `module: Node16`), `apps/web` (Next.js 15 App Router, admin-only),
  `apps/mobile` (not touched by this feature), `packages/db` (Prisma schema),
  `packages/shared` (DTOs, zod schemas, the typed API client).
- **Auth today:** `POST /auth/login` sets an httpOnly cookie `access_token` (a JWT).
  A global `AuthGuard` (`apps/api/src/auth/guards/auth.guard.ts`) requires it on every
  route unless the route or controller has `@Public()`. A global `RolesGuard` enforces
  `@Roles('ADMIN')` etc.; with no `@Roles` it lets the request through.
  `req.user` is `{ id, role }` (`AuthenticatedUser` in `apps/api/src/auth/jwt.strategy.ts`).
- **Web → API:** in production the browser calls same-origin `/api/...`; Next rewrites
  it to Railway (`apps/web/next.config.ts`). The shared client
  (`packages/shared/src/api/client.ts`, function `request`) always sends the cookie.
- **Soft delete:** `notDeleted()` and `visibleTimesheetWhere()` in
  `apps/api/src/common/prisma/soft-delete.util.ts`.
- **Dates:**
  - `Timesheet.workDate` is stored at **server-local midnight**. Parse input with
    `parseWorkDateString` and format output with `workDateToDayKey`, both from
    `@fabxpert/shared/workDate`.
  - `Project.startDate` / `dueDate` come from a date-only string through
    `z.coerce.date()`, i.e. **UTC midnight**. Format them with
    `date.toISOString().slice(0, 10)`. Do not use `workDateToDayKey` for them.
- **Names:** `formatPersonName({ firstName, lastName })` from `@fabxpert/shared/personName`.
- **Progress:** `loadProjectProgress(prisma, projectIds)` in
  `apps/api/src/assembly/project-progress.util.ts` returns `Map<projectId, percent>`;
  projects without an assembly list are absent from the map.
  `loadUntrackedActivityIds(prisma, projectIds)` in
  `apps/api/src/assembly/project-untracked-activities.util.ts` returns
  `Map<projectId, activityId[]>`.
- **Validation:** zod 4. `ZodValidationPipe` in `apps/api/src/common/pipes/zod-validation.pipe.ts`.
- **A small module to imitate:** `apps/api/src/activity/` (controller, service, module).
- **E2E tests:** `apps/api/test/*.e2e-spec.ts`, helpers in `apps/api/test/helpers/`
  (`createTestApp`, `login`, `authHeader`, `FIXTURES`, `E2E_PASSWORD`, `getTestPrisma`).
  The database is truncated and re-seeded before each spec file.

Commands (run from the repository root):

```bash
pnpm --filter @fabxpert/shared build
pnpm --filter @fabxpert/api typecheck
pnpm --filter @fabxpert/api lint
pnpm --filter @fabxpert/web typecheck
pnpm --filter @fabxpert/api test:e2e -- mcp
```

---

## 4. Phase 1 — Database

**Read first:** `packages/db/prisma/schema.prisma` (the `User` model and one recent model
such as `ProjectUntrackedActivity`), and the newest folder in
`packages/db/prisma/migrations/`.

### 4.1 Add to `schema.prisma`

Add the two enums next to the other enums, and the four models at the end of the file.

```prisma
enum OauthTokenType {
  ACCESS
  REFRESH
}

enum McpCallOutcome {
  OK
  INVALID_INPUT
  RATE_LIMITED
  ERROR
}

// ---------------------------------------------------------------------------
// OAuth for the read-only MCP server (see feature-docs/mcp-server.md).
// Codes and tokens are stored hashed (SHA-256); the plain value is shown once,
// to the client, and never kept.
// ---------------------------------------------------------------------------

/// One-time code handed to the client after the user approves; traded for tokens.
model OauthAuthorizationCode {
  id            String    @id @default(uuid())
  codeHash      String    @unique
  clientId      String
  redirectUri   String
  /// PKCE challenge (S256) the token request must match.
  codeChallenge String
  /// The MCP server URL the tokens are issued for.
  resource      String
  scope         String
  expiresAt     DateTime
  usedAt        DateTime?
  createdAt     DateTime  @default(now())

  userId String
  user   User   @relation(fields: [userId], references: [id], onDelete: Cascade)

  /// Set when the code is exchanged, so a replayed code can revoke that grant.
  grantId String?
  grant   OauthGrant? @relation(fields: [grantId], references: [id], onDelete: Cascade)

  @@index([expiresAt])
  @@map("oauth_authorization_codes")
}

/// One connection: a user who approved a client. Revoking it kills its tokens.
model OauthGrant {
  id         String    @id @default(uuid())
  clientId   String
  resource   String
  scope      String
  /// When the newest refresh token expires; a grant past it is dead.
  expiresAt  DateTime
  lastUsedAt DateTime?
  revokedAt  DateTime?
  createdAt  DateTime  @default(now())

  userId String
  user   User   @relation(fields: [userId], references: [id], onDelete: Cascade)

  tokens   OauthToken[]
  codes    OauthAuthorizationCode[]
  callLogs McpCallLog[]

  @@index([userId])
  @@map("oauth_grants")
}

model OauthToken {
  id        String         @id @default(uuid())
  tokenHash String         @unique
  type      OauthTokenType
  expiresAt DateTime
  /// Refresh tokens only: set when rotated. Presenting it again revokes the grant.
  usedAt    DateTime?
  createdAt DateTime       @default(now())

  grantId String
  grant   OauthGrant @relation(fields: [grantId], references: [id], onDelete: Cascade)

  @@index([grantId])
  @@index([expiresAt])
  @@map("oauth_tokens")
}

/// Audit trail: one row per MCP tool call.
model McpCallLog {
  id         String         @id @default(uuid())
  tool       String
  arguments  Json
  outcome    McpCallOutcome
  rowCount   Int?
  durationMs Int
  createdAt  DateTime       @default(now())

  userId String
  user   User   @relation(fields: [userId], references: [id])

  grantId String?
  grant   OauthGrant? @relation(fields: [grantId], references: [id], onDelete: SetNull)

  @@index([createdAt])
  @@index([userId, createdAt])
  @@map("mcp_call_logs")
}
```

In the `User` model, add these three back-relations next to the other relation lists:

```prisma
  oauthAuthorizationCodes OauthAuthorizationCode[]
  oauthGrants             OauthGrant[]
  mcpCallLogs             McpCallLog[]
```

### 4.2 Create the migration without `migrate dev`

Run from `packages/db`. Replace `<TS>` with a timestamp `YYYYMMDDHHMMSS` that sorts
**after** the newest existing migration folder (for example `20261207120000`).

```bash
git show HEAD:packages/db/prisma/schema.prisma > /tmp/schema.before.prisma
```

```bash
mkdir -p prisma/migrations/<TS>_mcp_oauth
```

```bash
pnpm exec prisma migrate diff --from-schema-datamodel /tmp/schema.before.prisma --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/<TS>_mcp_oauth/migration.sql
```

Open the generated `migration.sql` and confirm it contains **only**: two `CREATE TYPE`,
four `CREATE TABLE`, `CREATE INDEX` / `CREATE UNIQUE INDEX` on those four tables, and
`ALTER TABLE "<one of the four new tables>" ADD CONSTRAINT … FOREIGN KEY` (that is how
Prisma writes foreign keys — expected). If any statement touches a table that existed
before (`ALTER TABLE "users"`, `DROP …`, etc.), stop and report it.

Before applying, run `git status --short packages/db/prisma/migrations`. `migrate deploy`
applies **every** folder that is not yet in the database, so if it lists a migration
folder other than yours, do not run `migrate deploy` — use the `db execute` path below.

Apply it to the dev database and regenerate the client:

```bash
pnpm exec prisma migrate deploy
```

If `migrate deploy` is not safe (see above) or refuses because the dev database has migrations from another checkout
that are missing from this folder, do **not** reset anything. Apply the file directly and
mark it as applied instead:

```bash
pnpm exec prisma db execute --file prisma/migrations/<TS>_mcp_oauth/migration.sql --schema prisma/schema.prisma
```

```bash
pnpm exec prisma migrate resolve --applied <TS>_mcp_oauth
```

```bash
pnpm run generate
```

**Check:** `pnpm --filter @fabxpert/api typecheck` passes, and
`pnpm exec prisma migrate status` (from `packages/db`) reports no pending migrations.

---

## 5. Phase 2 — Configuration and a reusable "is this account allowed" lookup

### 5.1 `apps/api/src/mcp/mcp.config.ts` (new)

```ts
import { NotFoundException } from '@nestjs/common';

export const MCP_SCOPE = 'fabxpert:read';
export const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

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
```

The config is read from `process.env` on every call on purpose: the e2e spec sets the
variable before creating the app, and nothing needs a restart-time cache.

### 5.2 Document the variables in `apps/api/.env.example`

Add a block after the VAPID block:

```bash
# Read-only MCP server for Claude (feature-docs/mcp-server.md).
# Leave MCP_PUBLIC_BASE_URL unset to keep the feature off (endpoints answer 404).
# Production: the web app's public origin, e.g. https://fabxpert-web.vercel.app
# Local dev: http://localhost:4000
MCP_PUBLIC_BASE_URL=""
# Consent page. Defaults to ${MCP_PUBLIC_BASE_URL}/oauth/authorize.
# Local dev: http://localhost:3000/oauth/authorize
MCP_AUTHORIZE_URL=""
# Optional overrides. Defaults: fabxpert-claude, and Claude's two callback URLs.
MCP_OAUTH_CLIENT_ID=""
MCP_OAUTH_REDIRECT_URIS=""
```

### 5.3 Extract the account lookup out of `JwtStrategy`

**Read first:** `apps/api/src/auth/jwt.strategy.ts`,
`apps/api/src/auth/auth-user-cache.service.ts`, `apps/api/src/auth/auth.module.ts`.

The MCP guard needs the same "is this user still active, and what is their role" answer
the cookie login uses, including the cache that user deactivation already invalidates.

Create `apps/api/src/auth/auth-principal.service.ts`:

```ts
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUserCache } from './auth-user-cache.service';
import type { AuthenticatedUser } from './jwt.strategy';

/** Resolves a user id to the account allowed to act, for every kind of credential. */
@Injectable()
export class AuthPrincipalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AuthUserCache,
  ) {}

  /** Null when the account is missing, inactive or deleted. */
  async resolve(userId: string): Promise<AuthenticatedUser | null> {
    const cached = this.cache.get(userId);
    if (cached !== undefined) {
      return cached;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, isActive: true, deletedAt: true },
    });

    const principal =
      user && user.isActive && !user.deletedAt ? { id: user.id, role: user.role } : null;
    this.cache.set(userId, principal);
    return principal;
  }
}
```

Change `JwtStrategy` so its constructor takes `private readonly principals: AuthPrincipalService`
instead of `prisma` and `cache`, and `validate` becomes:

```ts
  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    const principal = await this.principals.resolve(payload.sub);
    if (!principal) {
      throw new UnauthorizedException();
    }
    return principal;
  }
```

Remove the now-unused imports from `jwt.strategy.ts`. In `auth.module.ts` add
`AuthPrincipalService` to both `providers` and `exports`.

**Check:** `pnpm --filter @fabxpert/api typecheck` passes and the existing auth tests
still pass: `pnpm --filter @fabxpert/api test:e2e -- auth`.

---

## 6. Phase 3 — OAuth server (API)

New files, all in `apps/api/src/mcp/oauth/`:

| File | Purpose |
|---|---|
| `oauth-token.util.ts` | Random tokens, hashing, PKCE. |
| `oauth-error.ts` | OAuth-shaped error responses. |
| `oauth.service.ts` | All OAuth logic. |
| `oauth-metadata.controller.ts` | The two `.well-known` documents. Public. |
| `oauth-token.controller.ts` | `POST /oauth/token`, `POST /oauth/revoke`. Public. |
| `oauth-authorize.controller.ts` | `POST /oauth/authorize/check` and `/decision`. Cookie session, ADMIN. |

Plus the shared request schema in `packages/shared` (6.1), and `apps/api/src/mcp/mcp.module.ts`.

### 6.1 Shared DTO: `packages/shared/src/dto/mcp.dto.ts` (new)

```ts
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
```

Register it:

- `packages/shared/package.json` → in `exports`, add (copy the shape of `./dto/activity.dto`):
  `"./dto/mcp.dto": { "types": "./dist/dto/mcp.dto.d.ts", "default": "./dist/dto/mcp.dto.js" }`
- `packages/shared/src/index.ts` → export the schemas and types from `./dto/mcp.dto`
  (follow how `./dto/report.dto` is exported there).

Run `pnpm --filter @fabxpert/shared build`.

### 6.2 `oauth-token.util.ts`

```ts
import { createHash, randomBytes } from 'node:crypto';

/** A fresh secret; the prefix only makes a leaked one recognizable. */
export function generateOpaqueToken(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`;
}

/** What is stored instead of the token itself. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** PKCE S256: the challenge a verifier must reproduce. */
export function pkceChallengeFromVerifier(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}
```

### 6.3 `oauth-error.ts`

OAuth clients expect `{ "error": "...", "error_description": "..." }`.

```ts
import { HttpException, HttpStatus } from '@nestjs/common';

export class OauthError extends HttpException {
  constructor(error: string, description: string, status = HttpStatus.BAD_REQUEST) {
    super({ error, error_description: description }, status);
  }
}

/** Deliberately one message for every reason a code or refresh token is refused. */
export function invalidGrant(): OauthError {
  return new OauthError('invalid_grant', 'The grant is invalid, expired or revoked');
}
```

### 6.4 `oauth.service.ts`

Constructor dependencies: `PrismaService`, `AuthPrincipalService`. The class is
`@Injectable()` and named `OauthService`.

Imports for this file:

```ts
import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { OauthAuthorizationRequest } from '@fabxpert/shared/dto/mcp.dto';
import { AuthPrincipalService } from '../../auth/auth-principal.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ACCESS_TOKEN_TTL_MS,
  AUTHORIZATION_CODE_TTL_MS,
  MCP_SCOPE,
  REFRESH_TOKEN_TTL_MS,
  normalizeResource,
  requireMcpConfig,
} from '../mcp.config';
import { invalidGrant } from './oauth-error';
import { generateOpaqueToken, hashToken, pkceChallengeFromVerifier } from './oauth-token.util';
```

Types used below:

```ts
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
```

Implement these methods exactly.

**`validateAuthorizationRequest(input: OauthAuthorizationRequest): ValidAuthorizationRequest`**

```ts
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
```

**`approve(userId, request): Promise<string>`** — creates the code, returns the redirect URL.

```ts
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
```

**`exchangeAuthorizationCode`**

```ts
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
```

**`refresh`**

```ts
  async refresh(params: { refreshToken: string; clientId?: string }): Promise<TokenResponse> {
    requireMcpConfig();

    const row = await this.prisma.oauthToken.findUnique({
      where: { tokenHash: hashToken(params.refreshToken) },
      include: { grant: true },
    });
    if (!row || row.type !== 'REFRESH') {
      throw invalidGrant();
    }
    // An already-rotated refresh token coming back means it was copied.
    if (row.usedAt) {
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

    const tokens = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.oauthToken.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) {
        return null;
      }
      // Old access tokens are left to expire on their own (at most an hour): a
      // call already in flight with one must not fail because of the rotation.
      return this.issueTokens(tx, row.grantId, row.grant.scope);
    });

    if (!tokens) {
      // Two requests raced for one refresh token: treated as a replay.
      await this.revokeGrant(row.grantId);
      throw invalidGrant();
    }
    return tokens;
  }
```

**`revokeGrant`, `revokeToken`, `authenticateAccessToken`**

```ts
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
```

### 6.5 `oauth-metadata.controller.ts`

```ts
import { Controller, Get } from '@nestjs/common';
import { Public } from '../../auth/decorators/public.decorator';
import { MCP_SCOPE, requireMcpConfig } from '../mcp.config';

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
```

### 6.6 `oauth-token.controller.ts`

The body arrives as `application/x-www-form-urlencoded` (Nest parses it by default) or
JSON, with snake_case field names.

```ts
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
```

### 6.7 `oauth-authorize.controller.ts`

These two endpoints are called by the consent page with the normal session cookie.

```ts
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Request } from 'express';
import {
  oauthAuthorizationDecisionSchema,
  oauthAuthorizationRequestSchema,
  type OauthAuthorizationRedirect,
  type OauthAuthorizationRequest,
} from '@fabxpert/shared/dto/mcp.dto';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../auth/jwt.strategy';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { OauthService } from './oauth.service';

@Controller('oauth/authorize')
@Roles('ADMIN')
export class OauthAuthorizeController {
  constructor(private readonly oauth: OauthService) {}

  /** Lets the page refuse a bad request before showing a consent screen. */
  @Post('check')
  @HttpCode(HttpStatus.OK)
  check(
    @Body(new ZodValidationPipe(oauthAuthorizationRequestSchema)) input: OauthAuthorizationRequest,
  ): { valid: true } {
    this.oauth.validateAuthorizationRequest(input);
    return { valid: true };
  }

  @Post('decision')
  @HttpCode(HttpStatus.OK)
  async decide(
    @Req() req: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ): Promise<OauthAuthorizationRedirect> {
    // A cross-site HTML form cannot send JSON, so this keeps another site from
    // approving on the user's behalf. Checked before the body is validated —
    // which is why this handler does not use ZodValidationPipe: a pipe runs
    // before the handler and would answer 400 first.
    if (!req.is('application/json')) {
      throw new UnsupportedMediaTypeException();
    }
    const parsed = oauthAuthorizationDecisionSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException('Validation failed');
    }
    const input = parsed.data;

    const request = this.oauth.validateAuthorizationRequest(input);
    const redirectTo = input.approve
      ? await this.oauth.approve(user.id, request)
      : this.oauth.deny(request);
    return { redirectTo };
  }
}
```

### 6.8 `apps/api/src/mcp/mcp.module.ts` and registration

Create the module with, for now, the three OAuth controllers and `OauthService`. It must
import `AuthModule` (for `AuthPrincipalService`) and `PrismaModule`. Add `McpModule` to the
`imports` array of `apps/api/src/app.module.ts`. Later phases add more providers and
controllers to this same module.

**Check:**

1. `pnpm --filter @fabxpert/api typecheck` passes.
2. With `MCP_PUBLIC_BASE_URL=http://localhost:4000` in `apps/api/.env` and the API
   running, `curl -s http://localhost:4000/.well-known/oauth-authorization-server`
   returns the metadata JSON. With the variable removed it returns `404`.

---

## 7. Phase 4 — The MCP endpoint and the four tools

**Order of work in this phase.** The sections below are grouped by file, but build them in
this order so a problem with the SDK shows up early:

1. 7.1 (install), 7.2 (guard), 7.3 (rate limiter).
2. 7.5 and 7.6 with `buildServer` registering **no tools yet** and an empty
   `McpDataService` class.
3. The smoke test described in the **Check** at the end of this phase. It must pass.
4. Only then 7.4 (the queries) and the four tool registrations in 7.5.

### 7.1 Install the SDK

```bash
pnpm --filter @fabxpert/api add @modelcontextprotocol/sdk
```

Verified on 2026-12-07: version 1.32.2 accepts `zod ^3.25 || ^4.0` (the repo uses zod 4)
and ships a CommonJS build. Imports use deep paths with a `.js` suffix:

```ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
```

The SDK also bundles its own OAuth router for Express. **Do not use it** — our OAuth
endpoints are the Nest controllers from Phase 3.

The SDK code samples below follow the 1.x API. If the installed version's types disagree
(a renamed option, a different callback signature), read
`node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.d.ts` and
`streamableHttp.d.ts` and adapt the **call**, never the behaviour described here.

### 7.2 `apps/api/src/mcp/mcp-auth.guard.ts`

```ts
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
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
```

### 7.3 `apps/api/src/mcp/mcp-rate-limiter.service.ts`

The API runs as a single instance, so an in-memory counter is enough.

```ts
import { Injectable } from '@nestjs/common';

const WINDOW_MS = 60_000;
const MAX_CALLS_PER_WINDOW = 60;

/** Caps tool calls per connection, so a looping client cannot hammer the database. */
@Injectable()
export class McpRateLimiter {
  private readonly windows = new Map<string, { startedAt: number; count: number }>();

  allow(grantId: string, now = Date.now()): boolean {
    const current = this.windows.get(grantId);
    if (!current || now - current.startedAt >= WINDOW_MS) {
      this.windows.set(grantId, { startedAt: now, count: 1 });
      return true;
    }
    current.count += 1;
    return current.count <= MAX_CALLS_PER_WINDOW;
  }
}
```

### 7.4 `apps/api/src/mcp/mcp-data.service.ts` — the queries

Constructor dependency: `PrismaService`. The class is `@Injectable()` and named
`McpDataService`. Every method returns
`{ payload: Record<string, unknown>; rowCount: number }`.

Imports for this file:

```ts
import { Injectable } from '@nestjs/common';
import { ProjectStatus } from '@prisma/client';
import { formatPersonName } from '@fabxpert/shared/personName';
import {
  isCalendarDateString,
  parseWorkDateString,
  workDateToDayKey,
} from '@fabxpert/shared/workDate';
import { loadProjectProgress } from '../assembly/project-progress.util';
import { loadUntrackedActivityIds } from '../assembly/project-untracked-activities.util';
import { notDeleted, visibleTimesheetWhere } from '../common/prisma/soft-delete.util';
import { PrismaService } from '../prisma/prisma.service';
```

Shared pieces at the top of the file:

```ts
export const PROJECT_PAGE_SIZE = 100;
export const ASSEMBLY_PAGE_SIZE = 100;
export const TIMESHEET_PAGE_SIZE = 300;
export const MAX_TIMESHEET_RANGE_DAYS = 92;

/** A problem with what the caller sent; its message is shown to the caller. */
export class McpToolInputError extends Error {}

export type McpToolData = { payload: Record<string, unknown>; rowCount: number };

/** The cursor is the number of rows already returned. */
function parseCursor(cursor: string | undefined): number {
  if (cursor === undefined) {
    return 0;
  }
  if (!/^\d{1,9}$/.test(cursor)) {
    throw new McpToolInputError('Cursor invalid.');
  }
  return Number.parseInt(cursor, 10);
}

function nextCursor(offset: number, pageSize: number, hasMore: boolean): string | null {
  return hasMore ? String(offset + pageSize) : null;
}

function toDateOnly(date: Date | null): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

/** Rounded down like the app shows it, so a project never reads as done early. */
function toWholePercent(percent: number | undefined): number | null {
  return percent === undefined ? null : Math.floor(percent);
}
```

Pagination technique used by all three list methods: query `take: pageSize + 1`; if more
than `pageSize` rows come back there is a next page; return only the first `pageSize`.

**`listProjects(status: ProjectStatus | undefined, cursor: string | undefined)`**

```ts
  async listProjects(status: ProjectStatus | undefined, cursor?: string): Promise<McpToolData> {
    const offset = parseCursor(cursor);

    const rows = await this.prisma.project.findMany({
      where: { ...notDeleted(), ...(status ? { status } : {}) },
      orderBy: [{ code: 'asc' }],
      skip: offset,
      take: PROJECT_PAGE_SIZE + 1,
      select: {
        id: true,
        code: true,
        name: true,
        denumireLucrare: true,
        finisaj: true,
        status: true,
        startDate: true,
        dueDate: true,
        weight: true,
        readyForExecution: true,
        company: { select: { name: true } },
        _count: { select: { assemblies: { where: notDeleted() } } },
      },
    });
    const page = rows.slice(0, PROJECT_PAGE_SIZE);
    const ids = page.map((row) => row.id);

    const [progress, withoutWeight] = await Promise.all([
      loadProjectProgress(this.prisma, ids),
      this.prisma.projectAssembly.groupBy({
        by: ['projectId'],
        where: { projectId: { in: ids }, weightPerPiece: null, ...notDeleted() },
        _count: { _all: true },
      }),
    ]);
    const withoutWeightByProject = new Map(
      withoutWeight.map((row) => [row.projectId, row._count._all]),
    );

    return {
      rowCount: page.length,
      payload: {
        proiecte: page.map((row) => ({
          cod: row.code,
          nume: row.name,
          denumire_lucrare: row.denumireLucrare,
          client: row.company.name,
          finisaj: row.finisaj,
          status: row.status,
          data_start: toDateOnly(row.startDate),
          termen: toDateOnly(row.dueDate),
          greutate_kg: row.weight,
          gata_de_executie: row.readyForExecution,
          progres_procent: toWholePercent(progress.get(row.id)),
          nr_ansamble: row._count.assemblies,
          ansamble_fara_greutate: withoutWeightByProject.get(row.id) ?? 0,
        })),
        next_cursor: nextCursor(offset, PROJECT_PAGE_SIZE, rows.length > PROJECT_PAGE_SIZE),
      },
    };
  }
```

`Project.weight` already holds the assembly-list total when a list exists (the assembly
module keeps it in sync), so it is read as is.

**`listProjectAssemblies(code: string, cursor?: string): Promise<McpToolData>`** — steps:

0. `const offset = parseCursor(cursor);`
1. `const project = await this.prisma.project.findFirst({ where: { code, ...notDeleted() }, select: { id: true, code: true, name: true } })`.
   Not found → `throw new McpToolInputError('Nu există niciun proiect cu acest cod.')`.
2. Tracked activities on this project:

   ```ts
   const [tracked, untrackedByProject] = await Promise.all([
     this.prisma.activity.findMany({
       where: { tracksAssemblies: true, isActive: true, ...notDeleted() },
       select: { id: true, name: true },
       orderBy: { name: 'asc' },
     }),
     loadUntrackedActivityIds(this.prisma, [project.id]),
   ]);
   const untracked = new Set(untrackedByProject.get(project.id) ?? []);
   const trackedHere = tracked.filter((activity) => !untracked.has(activity.id));
   const trackedIds = trackedHere.map((activity) => activity.id);
   const activityNameById = new Map(trackedHere.map((activity) => [activity.id, activity.name]));
   ```

3. The page of assemblies:

   ```ts
   const rows = await this.prisma.projectAssembly.findMany({
     where: { projectId: project.id, ...notDeleted() },
     orderBy: [{ position: 'asc' }, { name: 'asc' }],
     skip: offset,
     take: ASSEMBLY_PAGE_SIZE + 1,
     select: {
       id: true, name: true, quantity: true, profile: true, length: true, weightPerPiece: true,
     },
   });
   const page = rows.slice(0, ASSEMBLY_PAGE_SIZE);
   const assemblyIds = page.map((row) => row.id);
   ```

4. The ticks for those assemblies, from both sources (skip both queries when the page or
   `trackedIds` is empty):

   ```ts
   const [logged, manual] = await Promise.all([
     this.prisma.timesheetAssembly.findMany({
       where: {
         assemblyId: { in: assemblyIds },
         activityId: { in: trackedIds },
         timesheet: { deletedAt: null },
       },
       select: {
         assemblyId: true,
         activityId: true,
         quantityDone: true,
         timesheet: { select: { workDate: true } },
       },
     }),
     this.prisma.assemblyManualProgress.findMany({
       where: { assemblyId: { in: assemblyIds }, activityId: { in: trackedIds } },
       select: { assemblyId: true, activityId: true, quantityDone: true, updatedAt: true },
     }),
   ]);
   ```

   The `timesheet: { deletedAt: null }` filter is the same one
   `apps/api/src/assembly/assembly-progress.util.ts` uses, so the totals match the app.

5. Group in memory by `assemblyId` → `activityId`:
   - `cantitate_facuta` = sum of all `quantityDone` (both sources);
   - `din_care_manual` = sum of the manual rows only;
   - `bifari` = one entry per `(day, source)`, quantities summed, sorted by `data` then
     `sursa`. Day: `workDateToDayKey(timesheet.workDate)` for timesheets (`sursa: 'pontaj'`),
     `workDateToDayKey(updatedAt)` for manual rows (`sursa: 'manual'`).
   - Skip rows whose `quantityDone` is `0`. Skip an activity whose total is `0`.
   - Order each assembly's `activitati` by activity name with `localeCompare(…, 'ro')`.
6. Return `{ rowCount: page.length, payload }` where `payload` is:

   ```ts
   {
     proiect: { cod: project.code, nume: project.name },
     activitati_urmarite: trackedHere.map((activity) => ({ id: activity.id, nume: activity.name })),
     ansamble: page.map((row) => ({
       marca: row.name,
       cantitate: row.quantity,
       profil: row.profile,
       lungime_mm: row.length,
       greutate_buc_kg: row.weightPerPiece,
       activitati: /* the grouped entries for row.id from step 5, [] when none */,
     })),
     next_cursor: nextCursor(offset, ASSEMBLY_PAGE_SIZE, rows.length > ASSEMBLY_PAGE_SIZE),
   }
   ```

   Each entry of `activitati` is
   `{ activitate_id, activitate: activityNameById.get(id), cantitate_facuta, din_care_manual, bifari: [{ data, cantitate, sursa }] }`.

**`listTimesheets(from: string, to: string, cursor?: string)`**

```ts
  async listTimesheets(from: string, to: string, cursor?: string): Promise<McpToolData> {
    if (!isCalendarDateString(from) || !isCalendarDateString(to)) {
      throw new McpToolInputError('Datele trebuie să fie în formatul AAAA-LL-ZZ.');
    }
    const fromDate = parseWorkDateString(from);
    const toDate = parseWorkDateString(to);
    if (fromDate > toDate) {
      throw new McpToolInputError('„de_la” trebuie să fie înainte de „pana_la”.');
    }
    const rangeDays = Math.round((toDate.getTime() - fromDate.getTime()) / 86_400_000);
    if (rangeDays > MAX_TIMESHEET_RANGE_DAYS) {
      throw new McpToolInputError(
        `Intervalul poate avea cel mult ${MAX_TIMESHEET_RANGE_DAYS} de zile.`,
      );
    }
    const offset = parseCursor(cursor);
    // The day after `to`, at local midnight, so `to` itself is included.
    const endExclusive = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate() + 1);

    const rows = await this.prisma.timesheet.findMany({
      where: { ...visibleTimesheetWhere(), workDate: { gte: fromDate, lt: endExclusive } },
      orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: TIMESHEET_PAGE_SIZE + 1,
      select: {
        workDate: true,
        durationMinutes: true,
        // `notes` is left out on purpose: free text people wrote for each other.
        person: { select: { firstName: true, lastName: true } },
        activity: { select: { name: true } },
        project: { select: { code: true } },
      },
    });
    const page = rows.slice(0, TIMESHEET_PAGE_SIZE);

    return {
      rowCount: page.length,
      payload: {
        coloane: ['data', 'persoana', 'activitate', 'cod_proiect', 'minute'],
        randuri: page.map((row) => [
          workDateToDayKey(row.workDate),
          formatPersonName(row.person),
          row.activity?.name ?? null,
          row.project.code,
          row.durationMinutes,
        ]),
        next_cursor: nextCursor(offset, TIMESHEET_PAGE_SIZE, rows.length > TIMESHEET_PAGE_SIZE),
      },
    };
  }
```

Imports: `isCalendarDateString`, `parseWorkDateString`, `workDateToDayKey` from
`@fabxpert/shared/workDate`; `formatPersonName` from `@fabxpert/shared/personName`.

**`listActivities()`**

```ts
  async listActivities(): Promise<McpToolData> {
    const rows = await this.prisma.activity.findMany({
      where: notDeleted(),
      orderBy: { name: 'asc' },
      select: { id: true, name: true, color: true, tracksAssemblies: true, isActive: true },
    });
    return {
      rowCount: rows.length,
      payload: {
        activitati: rows.map((row) => ({
          id: row.id,
          nume: row.name,
          culoare: row.color,
          se_bifeaza_pe_ansamble: row.tracksAssemblies,
          activa: row.isActive,
        })),
      },
    };
  }
```

### 7.5 `apps/api/src/mcp/mcp-tools.service.ts` — tool registration, logging, rate limit

Constructor dependencies: `PrismaService`, `McpDataService`, `McpRateLimiter`.

```ts
import { Injectable, Logger } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { McpCallOutcome, Prisma, ProjectStatus } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { McpDataService, McpToolInputError, type McpToolData } from './mcp-data.service';
import { McpRateLimiter } from './mcp-rate-limiter.service';
import type { McpPrincipal } from './oauth/oauth.service';

type ToolResult = {
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

function errorResult(message: string): ToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

@Injectable()
export class McpToolsService {
  private readonly logger = new Logger(McpToolsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly data: McpDataService,
    private readonly rateLimiter: McpRateLimiter,
  ) {}

  /** A server for one request, with the caller baked into every tool. */
  buildServer(principal: McpPrincipal): McpServer {
    const server = new McpServer({ name: 'fabxpert', version: '1.0.0' });

    server.registerTool(
      'lista_proiecte',
      {
        title: 'Lista proiectelor',
        description:
          'Proiectele din FabXpert: cod, nume, denumirea lucrării, client, finisaj, status, ' +
          'data de start, termen, greutate (kg), gata de execuție, progres (%, calculat de ' +
          'FabXpert; null dacă proiectul nu are listă de ansamble), număr de ansamble și câte ' +
          'ansamble nu au greutate. Rezultatul e paginat: dacă next_cursor nu e null, apelează ' +
          'din nou cu cursor = next_cursor.',
        inputSchema: {
          status: z
            .enum(['IN_PREGATIRE', 'IN_PRODUCTIE', 'FINALIZAT', 'SUSPENDAT'])
            .optional()
            .describe('Filtrează după status. Fără el, toate proiectele.'),
          cursor: z.string().optional().describe('next_cursor din răspunsul anterior.'),
        },
        annotations: READ_ONLY,
      },
      (args) =>
        this.run(principal, 'lista_proiecte', args, () =>
          this.data.listProjects(args.status as ProjectStatus | undefined, args.cursor),
        ),
    );

    // Register the other three tools the same way — see the table below.

    return server;
  }

  private async run(
    principal: McpPrincipal,
    tool: string,
    args: Record<string, unknown>,
    load: () => Promise<McpToolData>,
  ): Promise<ToolResult> {
    const startedAt = Date.now();
    let outcome: McpCallOutcome = 'OK';
    let data: McpToolData | null = null;
    let message = 'A apărut o eroare. Încearcă din nou.';

    if (!this.rateLimiter.allow(principal.grantId)) {
      outcome = 'RATE_LIMITED';
      message = 'Prea multe cereri. Încearcă din nou peste un minut.';
    } else {
      try {
        data = await load();
      } catch (error) {
        if (error instanceof McpToolInputError) {
          outcome = 'INVALID_INPUT';
          message = error.message;
        } else {
          outcome = 'ERROR';
          this.logger.error(`MCP tool ${tool} failed`, error instanceof Error ? error.stack : error);
        }
      }
    }

    // The audit row comes first: if it cannot be written, nothing is returned.
    try {
      await this.prisma.mcpCallLog.create({
        data: {
          tool,
          arguments: args as Prisma.InputJsonObject,
          outcome,
          rowCount: data?.rowCount ?? null,
          durationMs: Date.now() - startedAt,
          userId: principal.userId,
          grantId: principal.grantId,
        },
      });
    } catch (error) {
      this.logger.error('MCP call log could not be written', error instanceof Error ? error.stack : error);
      return errorResult('A apărut o eroare. Încearcă din nou.');
    }

    if (!data) {
      return errorResult(message);
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(data.payload) }],
      structuredContent: data.payload,
    };
  }
}
```

The remaining three tools:

| Name | `inputSchema` | Calls | Description (Romanian, write it out in full) |
|---|---|---|---|
| `ansamble_proiect` | `cod: z.string().min(1).max(100)`, `cursor: z.string().optional()` | `data.listProjectAssemblies(args.cod, args.cursor)` | Ansamblele unui proiect: marcă, cantitate, profil, lungime (mm), greutate/bucată (kg) și, pentru fiecare activitate urmărită pe ansamble, cantitatea făcută și zilele în care s-a bifat. Explain `activitati_urmarite`, that a missing activity means 0, that `sursa` is `pontaj` or `manual`, and the pagination. |
| `pontaj` | `de_la: z.string()`, `pana_la: z.string()` (both described as `AAAA-LL-ZZ`), `cursor: z.string().optional()` | `data.listTimesheets(args.de_la, args.pana_la, args.cursor)` | Pontajele dintr-un interval (ambele capete incluse, cel mult 92 de zile). Explain the `coloane` / `randuri` format, that `minute` is the duration in minutes, and the pagination. |
| `activitati` | none (omit `inputSchema`) | `data.listActivities()` | Activitățile din FabXpert: id, nume, culoare, dacă se bifează pe ansamble și dacă e activă. |

For the tool without input, the SDK calls the handler without an `args` object: pass `{}`
as `args` to `run`.

Do **not** set an `outputSchema`. Do not register resources or prompts.

### 7.6 `apps/api/src/mcp/mcp.controller.ts`

```ts
import { Controller, Delete, Get, Post, Req, Res, UseGuards } from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Response } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { McpAuthGuard, type McpRequest } from './mcp-auth.guard';
import { McpToolsService } from './mcp-tools.service';

function methodNotAllowed(res: Response): void {
  res
    .status(405)
    .set('Allow', 'POST')
    .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
}

// @Public() only skips the cookie guard; McpAuthGuard is what protects this.
@Controller('mcp')
@Public()
@UseGuards(McpAuthGuard)
export class McpController {
  constructor(private readonly tools: McpToolsService) {}

  @Post()
  async handle(@Req() req: McpRequest, @Res() res: Response): Promise<void> {
    // Stateless: nothing survives the request, so any API instance can answer.
    const server = this.tools.buildServer(req.mcpPrincipal);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  // No server-initiated stream and no sessions to end.
  @Get()
  stream(@Res() res: Response): void {
    methodNotAllowed(res);
  }

  @Delete()
  endSession(@Res() res: Response): void {
    methodNotAllowed(res);
  }
}
```

Add `McpController`, `McpAuthGuard`, `McpToolsService`, `McpDataService`,
`McpRateLimiter` to `McpModule`.

**Check (step 3 of the order of work above).** Write a minimal
`apps/api/test/mcp.e2e-spec.ts` with a single test that sets
`process.env.MCP_PUBLIC_BASE_URL = 'https://fabxpert.test'` at the top of the file,
creates the app, and asserts that `POST /mcp` without a token returns `401` with a
`www-authenticate` header. Run `pnpm --filter @fabxpert/api test:e2e -- mcp`.

This proves the SDK loads under Jest. If Jest fails with a module-resolution or
"Cannot use import statement outside a module" error coming from the SDK or one of its
dependencies, **stop and report it** — do not rewrite the Jest configuration on your own.

---

## 8. Phase 5 — Admin API (connections and call log)

### 8.1 `apps/api/src/mcp/mcp-admin.controller.ts` + `mcp-admin.service.ts`

`@Controller('mcp-admin')`, `@Roles('ADMIN')` on the class. Cookie session (no
`@Public()`). Call `requireMcpConfig()` at the start of each handler.

| Route | Returns | Notes |
|---|---|---|
| `GET /mcp-admin/setup` | `McpSetupDto` | `{ connectorUrl: config.resource, clientId: config.clientId }` — what an admin pastes into Claude. |
| `GET /mcp-admin/connections` | `McpConnectionDto[]` | Grants with `revokedAt: null` and `expiresAt > now`, newest first. `personName` = `formatPersonName(grant.user.person)`. |
| `POST /mcp-admin/connections/:id/revoke` | `204` | First `findUnique` the grant by id and throw `NotFoundException` when it does not exist (`revokeGrant` itself uses `updateMany` and never throws). Then `OauthService.revokeGrant(id)`. Use `@HttpCode(HttpStatus.NO_CONTENT)`. |
| `GET /mcp-admin/calls?page=&pageSize=` | `PaginatedResponse<McpCallLogDto>` | `orderBy: { createdAt: 'desc' }`, `skip: (page - 1) * pageSize`, `take: pageSize`, plus a `count()`; `totalPages = Math.max(1, Math.ceil(total / pageSize))`. Use `parsePagination` from `apps/api/src/common/pagination/parse-pagination.util.ts` and the envelope from `@fabxpert/shared/dto/pagination.dto` (`{ data, meta: { page, pageSize, total, totalPages } }`). `arguments` = `JSON.stringify(row.arguments)`. |

Select only what the DTOs need (`user: { select: { person: { select: { firstName: true, lastName: true } } } }`).

### 8.2 Shared API client: `packages/shared/src/api/mcp.ts` (new)

Follow `packages/shared/src/api/activity.ts`. Functions:

```ts
checkOauthAuthorization(input: OauthAuthorizationRequest): Promise<{ valid: true }>          // POST /oauth/authorize/check
decideOauthAuthorization(input: OauthAuthorizationDecision): Promise<OauthAuthorizationRedirect> // POST /oauth/authorize/decision
getMcpSetup(): Promise<McpSetupDto>                                                           // GET /mcp-admin/setup
listMcpConnections(): Promise<McpConnectionDto[]>                                             // GET /mcp-admin/connections
revokeMcpConnection(id: string): Promise<void>                                                // POST /mcp-admin/connections/:id/revoke
listMcpCalls(params: { page: number; pageSize: number }): Promise<PaginatedResponse<McpCallLogDto>> // GET /mcp-admin/calls
```

Export them from `packages/shared/src/index.ts`. Run `pnpm --filter @fabxpert/shared build`.

**Check:** `pnpm --filter @fabxpert/api typecheck` and
`pnpm --filter @fabxpert/shared build` pass.

---

## 9. Phase 6 — Web app

### 9.1 Rewrites — `apps/web/next.config.ts`

In `rewrites()`, keep the existing `/api/:path*` entry and add after it (same `upstream`):

```ts
      // The MCP server and its OAuth endpoints live on the API but must be
      // reachable on this origin (feature-docs/mcp-server.md).
      { source: '/mcp', destination: `${upstream}/mcp` },
      { source: '/oauth/token', destination: `${upstream}/oauth/token` },
      { source: '/oauth/revoke', destination: `${upstream}/oauth/revoke` },
      {
        source: '/.well-known/oauth-protected-resource/:path*',
        destination: `${upstream}/.well-known/oauth-protected-resource/:path*`,
      },
      {
        source: '/.well-known/oauth-authorization-server',
        destination: `${upstream}/.well-known/oauth-authorization-server`,
      },
```

Do **not** add a rewrite for `/oauth/authorize` — that path is the Next.js page below.

In the same file, add a `headers()` function to `nextConfig` (next to `rewrites` and
`redirects`). The session cookie is `SameSite=None` in production, so without this another
site could load the consent page in an invisible frame and trick a logged-in admin into
clicking "Permite":

```ts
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
```

### 9.2 Let the login page return to the consent screen — `apps/web/app/login/page.tsx`

Today the page always sends an admin to `/`. Add a `next` query parameter that is honoured
**only** for the consent page, so it can never become an open redirect.

Add above the component:

```ts
/** The only place login may send someone back to; anything else is ignored. */
function readReturnPath(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const next = new URLSearchParams(window.location.search).get('next');
  return next && next.startsWith('/oauth/authorize?') ? next : null;
}
```

Replace **both** `router.replace('/')` calls in the file (the one in the session-check
effect and the one after a successful login) with:

```ts
router.replace(readReturnPath() ?? '/');
```

Change nothing else in the file.

### 9.3 Consent page — `apps/web/app/oauth/authorize/page.tsx` (new)

It sits outside the `(app)` route group on purpose: no sidebar, no app shell.
It is a client component (`'use client'`). Read the query string from
`window.location.search` inside `useEffect` (not `useSearchParams`, which would need a
Suspense boundary).

Behaviour, in order:

1. Build the request from the query string and validate it with the shared schema, which
   also gives it the right type (`URLSearchParams.get` returns `string | null`, so the
   object cannot be typed by hand):

   ```ts
   const query = new URLSearchParams(window.location.search);
   const parsed = oauthAuthorizationRequestSchema.safeParse({
     responseType: query.get('response_type'),
     clientId: query.get('client_id'),
     redirectUri: query.get('redirect_uri'),
     codeChallenge: query.get('code_challenge'),
     codeChallengeMethod: query.get('code_challenge_method'),
     state: query.get('state') ?? undefined,
     scope: query.get('scope') ?? undefined,
     resource: query.get('resource') ?? undefined,
   });
   ```

   `parsed.success === false` → show `Cererea de conectare nu este validă.` and stop
   (no API call, no buttons). Otherwise `const request = parsed.data`.
   Import `oauthAuthorizationRequestSchema` from `@fabxpert/shared`.
2. Call `getMe()`.
   - It throws an `ApiError` with `status === 401` → not logged in:
     `router.replace('/login?next=' + encodeURIComponent(window.location.pathname + window.location.search))`.
   - It throws anything else → show `Nu s-a putut contacta serverul.` and stop.
   - `me.role !== 'ADMIN'` → show: `Doar administratorii pot conecta Claude la FabXpert.`
3. Call `checkOauthAuthorization(request)`. If it throws → show
   `Cererea de conectare nu este validă.` and **no buttons**. Never redirect to the
   `redirect_uri` from the page itself; only navigate to a `redirectTo` the API returned.
4. Show the consent screen (copy below) with two buttons.
5. On click: `const { redirectTo } = await decideOauthAuthorization({ ...request, approve })`
   then `window.location.assign(redirectTo)`. Disable both buttons while the call runs.
   On error show `A apărut o eroare. Încearcă din nou.`

Romanian copy (exact):

- Heading: `Claude cere acces la FabXpert`
- `Conectat ca: {formatPersonName(me.person)}` (fall back to `me.email` when `me.person` is null)
- `Claude va putea citi:` followed by a list: `proiectele`, `listele de ansamble și stadiul lor`, `pontajele`, `activitățile`
- `Claude nu poate modifica sau șterge nimic.`
- `Poți opri accesul oricând din Administrare → Claude.`
- Buttons: `Refuză` (secondary) and `Permite` (primary)
- Loading state: `Se încarcă…`

Styling: reuse the layout and Tailwind classes of `apps/web/app/login/page.tsx`
(`<main className="flex min-h-dvh items-center justify-center bg-bg px-4">`, the wordmark
block, the primary button classes `rounded-md bg-accent py-[11px] text-sm font-medium text-accent-contrast`).
Secondary button: `rounded-md border border-border py-[11px] text-sm text-text-secondary`.
Card width: `max-w-[360px]`.

### 9.4 Admin tab — `apps/web/app/(app)/admin/`

**Read first:** `adminTabs.ts`, `page.tsx`, `UsersTab.tsx` (for `DataTable`,
`Pagination`, loading/error handling and the `active` prop pattern).

1. `adminTabs.ts`: add `'claude'` to `ADMIN_TABS`; make `parseAdminTab` accept `'claude'`;
   add `{ id: 'claude', label: 'Claude', icon: 'ti-plug-connected' }` to `ADMIN_TAB_ITEMS`.
2. New `McpTab.tsx` exporting `McpTab({ active }: { active: boolean })`. It loads data when
   `active` becomes true (same pattern as `UsersTab`). At the top it shows a small
   "how to connect" box from `getMcpSetup()`: the text
   `Pentru conectare, adaugă în Claude un conector personalizat cu:` followed by
   `URL: {connectorUrl}` and `Client ID: {clientId}` (both in a monospace, selectable
   `<code>`). If `getMcpSetup()` fails with status `404` the feature is switched off:
   show only `Conexiunea cu Claude nu este activată pe acest server.` and load nothing
   else. Below the box it renders two `DataTable`s:
   - **Conexiuni** (`storageKey="admin-mcp-connections"`): columns `Utilizator`
     (`personName`), `Conectat din` (`createdAt`), `Ultima folosire` (`lastUsedAt`, or `—`),
     and an action column with a `Revocă` button. On click ask
     `Revoci accesul lui {personName}?` with `window.confirm`, call `revokeMcpConnection`,
     then reload the list. Empty message: `Nicio conexiune activă.`
   - **Jurnal apeluri** (`storageKey="admin-mcp-calls"`): columns `Când` (`createdAt`),
     `Utilizator`, `Tool`, `Parametri` (`arguments`, monospace, truncated with `title`
     holding the full text), `Rezultat` (`OK` → `Reușit`, `INVALID_INPUT` → `Parametri greșiți`,
     `RATE_LIMITED` → `Limită depășită`, `ERROR` → `Eroare`), `Rânduri` (`rowCount` or `—`),
     `Durată` (`{durationMs} ms`). Server-side pagination with the `Pagination` component,
     page size 50. Empty message: `Niciun apel încă.`
   - Format date-times with `new Date(value).toLocaleString('ro-RO')`.
   - Errors: `apiErrorToastMessage(caught)` from `@/utils/apiToastMessage`, shown the way
     `UsersTab` shows its `error` state.
3. `page.tsx`: render the tab like the others:

   ```tsx
        {activatedTabs.has('claude') && (
          <div hidden={activeTab !== 'claude'}>
            <McpTab active={activeTab === 'claude'} />
          </div>
        )}
   ```

**Check:** `pnpm --filter @fabxpert/web typecheck` and `pnpm --filter @fabxpert/web lint`
pass. With both dev servers running and `MCP_*` variables set for local dev, opening
`http://localhost:3000/admin?tab=claude` shows the two empty tables.

---

## 10. Phase 7 — E2E tests

File: `apps/api/test/mcp.e2e-spec.ts` (extend the one from the Phase 4 check).
**Read first:** `apps/api/test/auth.e2e-spec.ts` and `apps/api/test/helpers/*`.

Setup:

- First lines of the file, before any `describe`:
  `process.env.MCP_PUBLIC_BASE_URL = 'https://fabxpert.test';`
- Constants: `CLIENT_ID = 'fabxpert-claude'`,
  `REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback'`.
- The `oauth_*` and `mcp_call_logs` tables are emptied automatically: the existing
  `TRUNCATE … users … CASCADE` in `test/helpers/database.ts` cascades to them.
  Do not edit that helper.
- In `beforeAll`, with `getTestPrisma()`, create the data the tools read: one activity with
  `tracksAssemblies: true` and a name no fixture uses (`Activity.name` is unique); two `ProjectAssembly` rows on `FIXTURES.projects.ready` (one
  with `weightPerPiece: null`; each needs `projectId`, a distinct `name`, `quantity` and
  `position`); one `Timesheet` for `FIXTURES.persons.employee1` on that
  project with that activity, a distinctive `notes` value (for example
  `'e2e-secret-note'`) and one `TimesheetAssembly`; one
  `AssemblyManualProgress`. Also set `email` and `phone` on that `Person` and `phone`,
  `email`, `contactPerson` on `FIXTURES.companies.c1` — the whitelist test needs sensitive
  values to exist, the timesheet note included.
- Work dates in the spec: build them at local midnight with `new Date(2026, 10, 3)`
  (3 November 2026 — the month is zero-based), the same convention the API stores.
  A `Timesheet` needs `personId`, `userId` (who entered it — use
  `FIXTURES.users.employee1.id`), `projectId`, `activityId`, `workDate`,
  `durationMinutes`. A `TimesheetAssembly` needs `timesheetId`, `assemblyId`,
  `activityId` (the same activity) and `quantityDone`. An `AssemblyManualProgress` needs
  `assemblyId`, `activityId`, `quantityDone` and `markedById` (use the admin user id).

Helpers to write inside the spec. The signatures are given in full because
`apps/api/tsconfig.json` type-checks the test folder in strict mode (Jest itself only
transpiles, so a missing type would pass the tests and still fail `typecheck`):

```ts
function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

// POST /oauth/authorize/decision as JSON with the given session cookie. Body:
// { responseType: 'code', clientId: CLIENT_ID, redirectUri: REDIRECT_URI,
//   codeChallenge: challenge, codeChallengeMethod: 'S256', state: 'e2e-state',
//   approve: true, ...overrides }
// The code is read from the answer with:
//   new URL(response.body.redirectTo).searchParams.get('code')
async function approve(
  app: INestApplication,
  cookieHeader: string,
  challenge: string,
  overrides: Record<string, unknown> = {},
): Promise<request.Response>

// POST /oauth/token as a form: .type('form').send({ grant_type: 'authorization_code',
//   code, code_verifier: verifier, client_id: CLIENT_ID, redirect_uri: REDIRECT_URI,
//   ...overrides })
async function exchange(
  app: INestApplication,
  code: string,
  verifier: string,
  overrides: Record<string, string> = {},
): Promise<request.Response>

// POST /mcp with Authorization: Bearer, Accept: 'application/json, text/event-stream',
// body { jsonrpc: '2.0', id: 1, method, params }
async function rpc(
  app: INestApplication,
  accessToken: string,
  method: string,
  params?: Record<string, unknown>,
): Promise<request.Response>

// rpc(app, token, 'tools/call', { name, arguments: args }) → response.body.result
// Successful calls: JSON.parse(result.content[0].text) is the payload.
// Failed calls: result.isError === true and content[0].text is a Romanian message,
// NOT JSON — never JSON.parse it.
async function callTool(
  app: INestApplication,
  accessToken: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ isError?: boolean; content: { type: string; text: string }[] }>
```

Write one more helper, `connect(app)`, that logs in as the admin fixture, approves,
exchanges and returns `{ accessToken, refreshToken }` — most cases start with it. Cases
that revoke a grant must call `connect` again for their own tokens instead of sharing
them with other cases.

Test cases (each is one `it`):

**Feature switch and discovery**
1. `POST /mcp` without a token → `401`, `www-authenticate` contains `resource_metadata=`.
2. `GET /.well-known/oauth-protected-resource/mcp` and the un-suffixed path → `200`,
   `resource` is `https://fabxpert.test/mcp`.
3. `GET /.well-known/oauth-authorization-server` → `code_challenge_methods_supported`
   equals `['S256']`, no `registration_endpoint` key.
4. With `MCP_PUBLIC_BASE_URL` deleted for the duration of the test → `POST /mcp`, both
   metadata URLs, `POST /oauth/token` and `POST /oauth/revoke` return `404`; and
   `GET /mcp-admin/setup` with the admin cookie returns `404` (restore the variable in
   `finally`).

**Authorization**
5. `POST /oauth/authorize/decision` without a cookie → `401`.
6. As `FIXTURES.users.employee1` → `403`.
7. Unknown `clientId` → `400`. Redirect URI not in the allowlist → `400`.
8. Sent as a form (`.type('form')`) instead of JSON → `415`.
9. `approve: false` → `redirectTo` has `error=access_denied` and the `state`, no `code`.
10. `approve: true` → `redirectTo` starts with `REDIRECT_URI`, has `code` and `state`.

**Token endpoint**
11. Valid exchange → `200` with `access_token`, `refresh_token`, `token_type: 'Bearer'`,
    `expires_in: 3600`.
12. Wrong but well-formed `code_verifier` (use a second `pkcePair().verifier`) → `400`
    `invalid_grant`. A malformed one would be `invalid_request` instead.
13. Wrong `redirect_uri` → `400` `invalid_grant`.
14. Same code twice → second answer `400`, and the access token from the first answer now
    gets `401` on `/mcp` (the grant was revoked).
15. Refresh → new token pair; the new access token works.
16. Old refresh token used again → `400`, and the grant is revoked (new access token → `401`).
17. Unknown `grant_type` → `400` `unsupported_grant_type`.
18. In the database, no `oauth_tokens.tokenHash` equals a plain token that was returned.

**MCP endpoint**
19. `tools/list` → exactly the four names `lista_proiecte`, `ansamble_proiect`, `pontaj`,
    `activitati`; every tool has `annotations.readOnlyHint === true`.
20. `GET /mcp` and `DELETE /mcp` with a valid token → `405`.
21. `lista_proiecte` → contains `FIXTURES.projects.ready.code`, does not contain
    `FIXTURES.projects.deleted.code`; the ready project has `nr_ansamble: 2` and
    `ansamble_fara_greutate: 1`.
22. `lista_proiecte` with `status: 'FINALIZAT'` → no fixture project (all are `IN_PREGATIRE`).
23. `ansamble_proiect` for the ready project → both assemblies; the one with a timesheet
    has a `bifari` entry with `sursa: 'pontaj'` and the timesheet's work day; the manual
    one has `sursa: 'manual'`.
24. `ansamble_proiect` with an unknown code → result has `isError: true`.
25. `pontaj` for a range containing the timesheet → one row
    `[day, 'EmployeeOne E2E', activity name, 'E2E-READY', minutes]`, and `coloane` is
    exactly `['data', 'persoana', 'activitate', 'cod_proiect', 'minute']`.
26. `pontaj` with dates 93 days apart (`2026-01-01` → `2026-04-04`), with
    `de_la > pana_la`, and with `2026-02-31` → each `isError: true`. Dates exactly 92 days
    apart (`2026-01-01` → `2026-04-03`) are accepted.
27. `activitati` → includes the inactive fixture activity with `activa: false`.
28. **Whitelist test.** Call all four tools, collect every object key recursively from the
    payloads, and assert the set is a subset of exactly:
    `proiecte, cod, nume, denumire_lucrare, client, finisaj, status, data_start, termen,
    greutate_kg, gata_de_executie, progres_procent, nr_ansamble, ansamble_fara_greutate,
    next_cursor, proiect, activitati_urmarite, id, ansamble, marca, cantitate, profil,
    lungime_mm, greutate_buc_kg, activitati, activitate_id, activitate, cantitate_facuta,
    din_care_manual, bifari, data, sursa, coloane, randuri, culoare,
    se_bifeaza_pe_ansamble, activa`.
    Also assert that the JSON text of all four payloads does not contain the email,
    phone and timesheet-note values seeded in `beforeAll`.

**Audit and revocation**
29. Start with `await getTestPrisma().mcpCallLog.deleteMany()` (earlier cases logged
    calls too). Then, after one successful and one invalid tool call, `mcp_call_logs` has
    exactly two rows for the admin user with outcomes `OK` and `INVALID_INPUT`, the right
    `tool`, and `arguments` equal to what was sent.
30. `GET /mcp-admin/connections` as admin lists the grant; as employee → `403`.
    `GET /mcp-admin/setup` as admin → `{ connectorUrl: 'https://fabxpert.test/mcp', clientId: 'fabxpert-claude' }`.
31. `POST /mcp-admin/connections/:id/revoke` → `204`; the access token then gets `401`;
    the refresh token gets `400`.
32. Set the admin user `isActive: false` directly with Prisma **and** call
    `app.get(AuthUserCache).invalidate(userId)` → the access token gets `401`. Restore
    `isActive: true` and invalidate again in `finally`.

**Check:** `pnpm --filter @fabxpert/api test:e2e -- mcp` passes, the full suite
(`pnpm --filter @fabxpert/api test:e2e`) still passes, and so do
`pnpm --filter @fabxpert/api typecheck` and `pnpm --filter @fabxpert/api lint` (the test
files are type-checked there, not by Jest).

---

## 11. Phase 8 — Docs, deploy, and connecting Claude

### 11.1 Docs to update

- `docs/architecture.md`: under `# apps/api` add a short "MCP server" paragraph (what it
  is, that it is read-only, that it has its own bearer-token guard) and link this file.
  Under `# Authentication` add one paragraph on OAuth for MCP.
- `apps/api/DEPLOY.md`: list the `MCP_*` variables.
- Set the **Status** line at the top of this file to "implemented" with the date.

### 11.2 Local smoke test with curl (optional, before deploying)

`apps/api/.env`: `MCP_PUBLIC_BASE_URL=http://localhost:4000`,
`MCP_AUTHORIZE_URL=http://localhost:3000/oauth/authorize`. Start the API.

```bash
curl -s -c /tmp/fx.jar -H 'Content-Type: application/json' -d '{"email":"<admin email>","password":"<admin password>"}' http://localhost:4000/auth/login
```

```bash
node -e "const c=require('crypto');const v=c.randomBytes(32).toString('base64url');console.log('VERIFIER='+v);console.log('CHALLENGE='+c.createHash('sha256').update(v).digest('base64url'))"
```

```bash
curl -s -b /tmp/fx.jar -H 'Content-Type: application/json' -d '{"responseType":"code","clientId":"fabxpert-claude","redirectUri":"https://claude.ai/api/mcp/auth_callback","codeChallenge":"<CHALLENGE>","codeChallengeMethod":"S256","state":"x","approve":true}' http://localhost:4000/oauth/authorize/decision
```

Copy the `code` from `redirectTo`, then:

```bash
curl -s -d grant_type=authorization_code -d code=<CODE> -d code_verifier=<VERIFIER> -d client_id=fabxpert-claude --data-urlencode redirect_uri=https://claude.ai/api/mcp/auth_callback http://localhost:4000/oauth/token
```

```bash
curl -s -H 'Authorization: Bearer <ACCESS_TOKEN>' -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"activitati","arguments":{}}}' http://localhost:4000/mcp
```

Use dev seed credentials from the local `.env`; never paste real passwords into files.

### 11.3 Production

1. Railway (API service): set `MCP_PUBLIC_BASE_URL` to the web app's public origin
   (for example `https://fabxpert-web.vercel.app`). Leave the other `MCP_*` unset.
2. Deploy API and web. The migration runs on API start (`start:prod`).
3. Verify from any machine:

   ```bash
   curl -s https://fabxpert-web.vercel.app/.well-known/oauth-protected-resource/mcp
   ```

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' -X POST https://fabxpert-web.vercel.app/mcp
   ```

   Expected: the metadata JSON, then `401`. A `404` on the first means the Vercel rewrite
   is not active (check `NEXT_PUBLIC_API_URL` on Vercel) or the variable is not set on
   Railway.
4. In Claude: **Customize → Connectors → Add custom connector**. URL
   `https://fabxpert-web.vercel.app/mcp`, sign-in method **OAuth**, option
   **Your own OAuth client**, client ID `fabxpert-claude`, no client secret.
5. Click **Connect**, log in to FabXpert, press **Permite**. Ask Claude:
   "Folosește FabXpert și arată-mi activitățile."
6. In FabXpert, **Administrare → Claude**: the connection and the call appear. Press
   **Revocă** and confirm the next question in Claude fails until reconnecting.

If the public URL ever changes (custom domain), `MCP_PUBLIC_BASE_URL` must change with it
and every user has to add the connector again.

---

## 12. Security checklist — all must be true before release

Checked 2026-12-07 against the code and `apps/api/test/mcp.e2e-spec.ts`. Not covered by a
test, only by reading the code: the 5-minute expiry of a code, the hashing of codes (tokens
are tested), the `resource` check on an access token, the consent page's navigation and the
login `next` filter.

- [x] With `MCP_PUBLIC_BASE_URL` unset, the public endpoints answer `404` and no handler
      of the feature does any work (see "Feature switch" in 2.1).
- [x] There is no client registration endpoint.
- [x] `redirect_uri` is compared by exact string match against the allowlist, in the
      authorization request **and** again at the token endpoint.
- [x] PKCE `S256` is mandatory; `plain` is rejected by the schemas.
- [x] Authorization codes are single use, expire in 5 minutes, and a replay revokes the grant.
- [x] Refresh tokens rotate; a replay after the 60-second retry grace revokes the grant.
- [x] A user who is deactivated, deleted or no longer an admin has their grants revoked.
- [x] Only SHA-256 hashes of codes and tokens are stored. Plain values are never logged.
- [x] Access tokens are accepted only when the grant's `resource` equals this server's URL.
- [x] Every `/mcp` request re-checks that the user is active and `ADMIN`.
- [x] `/oauth/authorize/decision` requires the session cookie, the `ADMIN` role and a JSON body.
- [x] The consent page never navigates to a URL that did not come from the API.
- [x] `/oauth/authorize` is served with `frame-ancestors 'none'` and `X-Frame-Options: DENY`.
- [x] The login `next` parameter only accepts paths starting with `/oauth/authorize?`.
- [x] The tools use explicit `select`s. The generic ones build them only from
      `mcp-catalog.ts`. The whitelist tests pass, including the catalog-against-schema
      check and the sweep over every entity.
- [x] No private column of 2.3 is in the catalog, and medical leave never appears.
- [x] Every tool call writes a `mcp_call_logs` row before returning data.
- [x] `tools/list` returns exactly eight tools, all `readOnlyHint: true`.

---

## 13. Assumptions that could not be verified from the repository

The guide was checked against the code on 2026-12-07. These points depend on things
outside the repository; confirm each one at the step named.

| Assumption | Where it shows up | If it is wrong |
|---|---|---|
| ~~The SDK API matches the samples and loads under Jest (CommonJS).~~ **Confirmed 2026-12-07** with SDK 1.32.2 (see "As built" for the one change). | — | — |
| ~~In stateless mode `tools/list` and `tools/call` work without a prior `initialize`.~~ **Confirmed 2026-12-07** by the e2e tests. | — | — |
| Claude accepts a pre-registered public client (client ID, no secret), sends `resource`, and uses `https://claude.ai/api/mcp/auth_callback`. | Section 11.3, steps 4–5. | Read the redirect URI Claude actually used from the failed request and add it to `MCP_OAUTH_REDIRECT_URIS`; anything else, report. |
| `NEXT_PUBLIC_API_URL` on Vercel is the absolute Railway URL (otherwise `next.config.ts` adds no rewrites at all). | Section 11.3, step 3. | Fix the variable on Vercel; no code change. |
| The size of a tool result Claude accepts is unknown. | Page sizes in 7.4. | Lower `PROJECT_PAGE_SIZE`, `ASSEMBLY_PAGE_SIZE` or `TIMESHEET_PAGE_SIZE`. |

---

## 14. Out of scope (do not build)

- Employee (`EMPLOYEE` role) access.
- Dynamic client registration, client-ID metadata documents, client secrets.
- Any tool that writes; MCP resources, prompts, subscriptions or server-sent streams.
- Per-user tool permissions, log retention/cleanup, log export.
- Changes to `apps/mobile` or to the admin impersonation mirror.
