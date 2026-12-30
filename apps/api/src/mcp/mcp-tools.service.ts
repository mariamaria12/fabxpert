import { Injectable, Logger } from '@nestjs/common';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { McpCallOutcome, Prisma } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { ENTITY_NAMES } from './mcp-catalog';
import { McpDataService, McpToolInputError, type McpToolData } from './mcp-data.service';
import { describeGuide, GUIDE_CHAPTER_IDS } from './mcp-guide';
import {
  AGGREGATE_MAX_ROWS,
  AGGREGATE_OPERATIONS,
  FILTER_OPERATORS,
  McpQueryService,
  PERIODS,
  QUERY_DEFAULT_LIMIT,
  QUERY_MAX_LIMIT,
} from './mcp-query.service';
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
// Room for a generic query with long filter lists, so the log still says what was read.
const MAX_LOGGED_ARGUMENTS_LENGTH = 20_000;
const MAX_LOGGED_TOOL_NAME_LENGTH = 100;
const PAGINATION_HINT =
  'Rezultatul e paginat: dacă next_cursor nu e null, apelează din nou cu cursor = next_cursor.';

/** Sent when a client connects, so Claude knows when to reach for the guide. */
const SERVER_INSTRUCTIONS =
  'FabXpert: proiecte, pontaje, concedii și ore suplimentare ale unei firme de confecții ' +
  'metalice. Pentru întrebări despre cum se folosește aplicația („cum fac…?”, „unde găsesc…?”, ' +
  '„de ce nu apare…?”) citește ghid înainte să răspunzi. Când utilizatorul vrea ceva nou, o ' +
  'schimbare sau raportează o problemă, citește din ghid capitolele cereri-de-functionalitati ' +
  'și arhitectura și urmează pașii de acolo. Pentru cifre și situații concrete ' +
  'folosește celelalte tool-uri.';

const cursorArgument = z.string().optional().describe('next_cursor din răspunsul anterior.');

const entityArgument = z
  .enum(ENTITY_NAMES)
  .describe('Entitatea citită. Câmpurile fiecăreia sunt în structura_date.');

const filtersArgument = z
  .array(
    z.object({
      camp: z.string().min(1).max(200).describe('Câmpul, de ex. „data” sau „persoana.nume”.'),
      operator: z.enum(FILTER_OPERATORS),
      valoare: z
        .union([
          z.string().max(1000),
          z.number(),
          z.boolean(),
          z.array(z.union([z.string().max(1000), z.number()])).max(500),
        ])
        .optional()
        .describe(
          'Valoarea comparată. Datele se dau ca AAAA-LL-ZZ și înseamnă toată ziua. ' +
            '„in”/„nu_in” cer o listă; „este_gol” cere true sau false.',
        ),
    }),
  )
  .max(30)
  .optional()
  .describe('Condiții legate prin ȘI.');

const QUERY_TOOLS_HINT =
  'Câmpurile unei relații se cer cu punct: „persoana.nume”, „proiect.client.nume” (cel mult 3 ' +
  'niveluri). Nu sunt disponibile deloc: telefoanele și e-mailurile angajaților, persoana de ' +
  'contact a clienților și telefonul ei, concediile medicale, datele de autentificare. Rândurile ' +
  'șterse din aplicație nu apar.';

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
    query: McpQueryService,
  ) {
    this.tools = [
      defineTool({
        name: 'ghid',
        title: 'Ghid de utilizare',
        description:
          'Ghidul de utilizare FabXpert, pentru administratori: cum se face ceva în aplicație, ' +
          'unde se găsește, ce înseamnă un termen, de ce nu apare ceva. Folosește-l la orice ' +
          'întrebare despre funcționalități. Conține și arhitectura aplicației și cum se scrie ' +
          'o cerere de funcționalitate pentru dezvoltator, cu prompturi gata făcute. Fără argument: cuprinsul, cu întrebările din ' +
          'fiecare capitol. Cu „capitole”: textul lor complet. Răspunde scurt, cu pașii și ' +
          'calea din meniu (📍), folosind numele butoanelor din ghid. Dacă ghidul nu acoperă ' +
          'întrebarea, spune asta și nu ghici; utilizatorul poate întreba dezvoltatorul aplicației.',
        input: z.object({
          capitole: z
            .array(z.enum(GUIDE_CHAPTER_IDS))
            .min(1)
            .max(4)
            .optional()
            .describe('Capitolele citite. Fără ele, cuprinsul.'),
        }),
        load: async (args) => describeGuide(args.capitole),
      }),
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
          'durata lucrată, în minute; „activitate” și „nota” (textul scris la pontaj) pot fi null. ' +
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
          'ODIHNA, NEPLATIT, RECUPERARE sau BLOOD_DONATION (donare de sânge). Concediile ' +
          'medicale nu sunt disponibile și nu apar deloc. ' +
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
      defineTool({
        name: 'structura_date',
        title: 'Structura datelor',
        description:
          'Ce entități și câmpuri se pot citi cu interogare și agregare. Fără argument: lista ' +
          'entităților, cu descriere și numele câmpurilor. Cu „entitate”: fiecare câmp cu tipul, ' +
          'valorile permise și descrierea. Apelează-l înainte de prima interogare pe o entitate. ' +
          QUERY_TOOLS_HINT,
        input: z.object({ entitate: entityArgument.optional() }),
        load: async (args) => query.describe(args.entitate),
      }),
      defineTool({
        name: 'interogare',
        title: 'Interogare',
        description:
          'Citește rânduri din orice entitate din structura_date, cu filtre, ordonare și ' +
          'paginare. Format compact: „coloane” o singură dată, „randuri” cu valorile în aceeași ' +
          'ordine; „total” e numărul tuturor rândurilor care trec de filtre. Fără „campuri” ' +
          `întoarce toate câmpurile entității, fără relații. ${QUERY_TOOLS_HINT} ` +
          'Pentru totaluri și sume pe grupuri folosește agregare, nu aduna pagini. ' +
          PAGINATION_HINT,
        input: z.object({
          entitate: entityArgument,
          campuri: z
            .array(z.string().min(1).max(200))
            .max(60)
            .optional()
            .describe('Câmpurile întoarse, în ordine.'),
          filtre: filtersArgument,
          ordonare: z
            .array(
              z.object({
                camp: z.string().min(1).max(200),
                directie: z.enum(['asc', 'desc']).optional(),
              }),
            )
            .max(5)
            .optional()
            .describe('Ordinea rândurilor; implicit cea a id-ului.'),
          limita: z
            .number()
            .int()
            .min(1)
            .max(QUERY_MAX_LIMIT)
            .optional()
            .describe(`Rânduri pe pagină, implicit ${QUERY_DEFAULT_LIMIT}.`),
          cursor: cursorArgument,
        }),
        load: (args) => query.query(args),
      }),
      defineTool({
        name: 'agregare',
        title: 'Agregare',
        description:
          'Totaluri pe grupuri pentru orice entitate din structura_date: număr de rânduri, ' +
          'sumă, medie, minim și maxim, grupate după câmpuri (și relații, cu punct). Câmpurile ' +
          'de tip dată se pot grupa pe „zi”, „luna” sau „an”. Exemplu, orele pe persoană și lună: ' +
          'entitate „pontaje”, grupare [{camp: „persoana.nume”}, {camp: „persoana.prenume”}, ' +
          '{camp: „data”, perioada: „luna”}], calcule [{operatie: „suma”, camp: „minute”}]. ' +
          `Citește cel mult ${AGGREGATE_MAX_ROWS} de rânduri; peste asta cere filtre mai strânse. ` +
          QUERY_TOOLS_HINT,
        input: z.object({
          entitate: entityArgument,
          filtre: filtersArgument,
          grupare: z
            .array(
              z.object({
                camp: z.string().min(1).max(200),
                perioada: z.enum(PERIODS).optional(),
              }),
            )
            .max(6)
            .optional()
            .describe('Câmpurile după care se grupează; fără ele, un singur total.'),
          calcule: z
            .array(
              z.object({
                operatie: z.enum(AGGREGATE_OPERATIONS),
                camp: z.string().min(1).max(200).optional(),
              }),
            )
            .max(10)
            .optional()
            .describe('Ce se calculează pe fiecare grup; implicit numărul de rânduri.'),
        }),
        load: (args) => query.aggregate(args),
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
      { capabilities: { tools: {} }, instructions: SERVER_INSTRUCTIONS },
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
