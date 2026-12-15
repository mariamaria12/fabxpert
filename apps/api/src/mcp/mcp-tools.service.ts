import { Injectable, Logger } from '@nestjs/common';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { McpCallOutcome, Prisma } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { McpDataService, McpToolInputError, type McpToolData } from './mcp-data.service';
import { McpRateLimiter } from './mcp-rate-limiter.service';
import type { McpPrincipal } from './oauth/oauth.service';

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

type Tool = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Validates what the client sent, then reads the data. */
  load: (rawArguments: unknown) => Promise<McpToolData>;
};

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const MAX_LOGGED_ARGUMENTS_LENGTH = 2000;
const MAX_LOGGED_TOOL_NAME_LENGTH = 100;
const PAGINATION_HINT =
  'Rezultatul e paginat: dacă next_cursor nu e null, apelează din nou cu cursor = next_cursor.';

const cursorArgument = z.string().optional().describe('next_cursor din răspunsul anterior.');

function defineTool<Input extends z.ZodObject>(definition: {
  name: string;
  title: string;
  description: string;
  input: Input;
  load: (args: z.infer<Input>) => Promise<McpToolData>;
}): Tool {
  return {
    name: definition.name,
    title: definition.title,
    description: definition.description,
    inputSchema: z.toJSONSchema(definition.input),
    load: (rawArguments) => {
      const parsed = definition.input.safeParse(rawArguments ?? {});
      if (!parsed.success) {
        const problems = parsed.error.issues
          .map((issue) => `${issue.path.join('.') || 'argumente'}: ${issue.message}`)
          .join('; ');
        throw new McpToolInputError(`Argumente invalide. ${problems}`);
      }
      return definition.load(parsed.data);
    },
  };
}

function errorResult(message: string): ToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

/** What the caller sent, as it goes in the audit row; oversized input is not kept. */
function toLoggedArguments(rawArguments: unknown): Prisma.InputJsonObject {
  if (typeof rawArguments !== 'object' || rawArguments === null || Array.isArray(rawArguments)) {
    return {};
  }
  if (JSON.stringify(rawArguments).length > MAX_LOGGED_ARGUMENTS_LENGTH) {
    return { truncated: true };
  }
  return rawArguments as Prisma.InputJsonObject;
}

/**
 * The tools Claude can call. All of them read; none writes. Tool names,
 * argument names and descriptions are Romanian on purpose: the customer
 * specified them and reads them through Claude.
 */
@Injectable()
export class McpToolsService {
  private readonly logger = new Logger(McpToolsService.name);
  private readonly tools: Tool[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly rateLimiter: McpRateLimiter,
    data: McpDataService,
  ) {
    this.tools = [
      defineTool({
        name: 'lista_proiecte',
        title: 'Lista proiectelor',
        description:
          'Proiectele din FabXpert: cod, nume, denumirea lucrării, client, finisaj, status, ' +
          'data de start, termen, greutate (kg), gata de execuție, progres (%, calculat de ' +
          'FabXpert; null dacă proiectul nu are listă de ansamble), număr de ansamble și câte ' +
          `ansamble nu au greutate. ${PAGINATION_HINT}`,
        input: z.object({
          status: z
            .enum(['IN_PREGATIRE', 'IN_PRODUCTIE', 'FINALIZAT', 'SUSPENDAT'])
            .optional()
            .describe('Filtrează după status. Fără el, toate proiectele.'),
          cursor: cursorArgument,
        }),
        load: (args) => data.listProjects(args.status, args.cursor),
      }),
      defineTool({
        name: 'ansamble_proiect',
        title: 'Ansamblele unui proiect',
        description:
          'Ansamblele unui proiect: marcă, cantitate, profil, lungime (mm), greutate pe bucată ' +
          '(kg) și, pentru fiecare activitate urmărită pe ansamble, cantitatea făcută și zilele ' +
          'în care s-a bifat. „activitati_urmarite” sunt activitățile care se bifează pe ' +
          'ansamblele acestui proiect; o activitate care lipsește din lista unui ansamblu ' +
          'înseamnă 0 bucăți făcute. În „bifari”, „sursa” este „pontaj” (bifat de muncitor ' +
          'într-un pontaj, cu data zilei lucrate) sau „manual” (închis de un administrator, cu ' +
          `data la care a fost setat). ${PAGINATION_HINT}`,
        input: z.object({
          cod: z.string().min(1).max(100).describe('Codul proiectului, ca în lista_proiecte.'),
          cursor: cursorArgument,
        }),
        load: (args) => data.listProjectAssemblies(args.cod, args.cursor),
      }),
      defineTool({
        name: 'pontaj',
        title: 'Pontaje',
        description:
          'Pontajele dintr-un interval de zile lucrate (ambele capete incluse, cel mult 92 de ' +
          'zile). Format compact: „coloane” dă numele coloanelor o singură dată, iar fiecare ' +
          'element din „randuri” este un rând cu valorile în aceeași ordine. „minute” este ' +
          'durata lucrată, în minute; „activitate” poate fi null. ' +
          PAGINATION_HINT,
        input: z.object({
          de_la: z.string().describe('Prima zi, în formatul AAAA-LL-ZZ.'),
          pana_la: z.string().describe('Ultima zi, în formatul AAAA-LL-ZZ.'),
          cursor: cursorArgument,
        }),
        load: (args) => data.listTimesheets(args.de_la, args.pana_la, args.cursor),
      }),
      defineTool({
        name: 'concedii',
        title: 'Concedii',
        description:
          'Cererile de concediu care se suprapun cu un interval de zile (ambele capete ' +
          'incluse, cel mult 366 de zile). Format compact, ca la pontaj: „coloane” dă numele ' +
          'coloanelor o singură dată, iar „randuri” are valorile în aceeași ordine. „tip” este ' +
          'ODIHNA, MEDICAL, NEPLATIT, RECUPERARE sau BLOOD_DONATION (donare de sânge). ' +
          '„status” este IN_ASTEPTARE, APROBAT sau RESPINS. „zile_lucratoare” numără zilele ' +
          'dintre de_la și pana_la fără weekend și sărbători legale. „minute” are valoare doar ' +
          'la o RECUPERARE luată pe ore (o singură zi), iar atunci „zile_lucratoare” e null; ' +
          'altfel „minute” e null și concediul e pe zile întregi. „motiv” este textul scris la ' +
          `cerere și poate fi null. ${PAGINATION_HINT}`,
        input: z.object({
          de_la: z.string().describe('Prima zi, în formatul AAAA-LL-ZZ.'),
          pana_la: z.string().describe('Ultima zi, în formatul AAAA-LL-ZZ.'),
          status: z
            .enum(['IN_ASTEPTARE', 'APROBAT', 'RESPINS'])
            .optional()
            .describe('Filtrează după status. Fără el, toate cererile.'),
          cursor: cursorArgument,
        }),
        load: (args) => data.listLeaveRequests(args.de_la, args.pana_la, args.status, args.cursor),
      }),
      defineTool({
        name: 'activitati',
        title: 'Activități',
        description:
          'Activitățile din FabXpert: id, nume, culoare, dacă se bifează pe ansamble și dacă ' +
          'este activă.',
        input: z.object({}),
        load: () => data.listActivities(),
      }),
    ];
  }

  /** A server for one request, with the caller baked into every call. */
  buildServer(principal: McpPrincipal): Server {
    // The SDK's higher-level server validates arguments itself and answers
    // before our code runs, which would leave refused calls out of the audit
    // log. Handling the two requests directly keeps every call on record.
    const server = new Server(
      { name: 'fabxpert', version: '1.0.0' },
      { capabilities: { tools: {} } },
    );

    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: this.tools.map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema as { type: 'object' },
        annotations: READ_ONLY,
      })),
    }));
    server.setRequestHandler(CallToolRequestSchema, (request) =>
      this.call(principal, request.params.name, request.params.arguments),
    );

    return server;
  }

  private async call(
    principal: McpPrincipal,
    name: string,
    rawArguments: unknown,
  ): Promise<ToolResult> {
    const startedAt = Date.now();
    const tool = this.tools.find((candidate) => candidate.name === name);
    let outcome: McpCallOutcome = 'OK';
    let data: McpToolData | null = null;
    let message = 'A apărut o eroare. Încearcă din nou.';

    if (!this.rateLimiter.allow(principal.grantId)) {
      outcome = 'RATE_LIMITED';
      message = 'Prea multe cereri. Încearcă din nou peste un minut.';
    } else if (!tool) {
      outcome = 'INVALID_INPUT';
      message = 'Nu există acest tool.';
    } else {
      try {
        data = await tool.load(rawArguments);
      } catch (error) {
        if (error instanceof McpToolInputError) {
          outcome = 'INVALID_INPUT';
          message = error.message;
        } else {
          outcome = 'ERROR';
          this.logger.error(
            `MCP tool ${tool.name} failed`,
            error instanceof Error ? error.stack : error,
          );
        }
      }
    }

    // The audit row comes first: if it cannot be written, nothing is returned.
    try {
      await this.prisma.mcpCallLog.create({
        data: {
          tool: tool?.name ?? name.slice(0, MAX_LOGGED_TOOL_NAME_LENGTH),
          arguments: toLoggedArguments(rawArguments),
          outcome,
          rowCount: data?.rowCount ?? null,
          durationMs: Date.now() - startedAt,
          userId: principal.userId,
          grantId: principal.grantId,
        },
      });
    } catch (error) {
      this.logger.error(
        'MCP call log could not be written',
        error instanceof Error ? error.stack : error,
      );
      return errorResult('A apărut o eroare. Încearcă din nou.');
    }

    if (!data) {
      return errorResult(message);
    }
    return { content: [{ type: 'text', text: JSON.stringify(data.payload) }] };
  }
}
