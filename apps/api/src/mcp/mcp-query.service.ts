import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  isCalendarDateString,
  parseWorkDateString,
  workDateToDayKey,
} from '@fabxpert/shared/workDate';
import { PrismaService } from '../prisma/prisma.service';
import {
  CATALOG,
  ENTITY_NAMES,
  type CatalogEntity,
  type EntityName,
  type ListField,
  type ReadableModel,
  type ScalarField,
} from './mcp-catalog';
import { McpToolInputError, type McpToolData } from './mcp-data.service';

export const QUERY_DEFAULT_LIMIT = 200;
export const QUERY_MAX_LIMIT = 500;
/** Rows an aggregation may read; past it the caller has to narrow the filters. */
export const AGGREGATE_MAX_ROWS = 50_000;
export const AGGREGATE_MAX_GROUPS = 5_000;
const MAX_RELATION_DEPTH = 3;
const MAX_CURSOR = 999_999_999;
const ROMANIAN_TIME_ZONE = 'Europe/Bucharest';

export const FILTER_OPERATORS = [
  'egal',
  'diferit',
  'mai_mic',
  'mai_mic_sau_egal',
  'mai_mare',
  'mai_mare_sau_egal',
  'in',
  'nu_in',
  'contine',
  'incepe_cu',
  'este_gol',
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];

export const AGGREGATE_OPERATIONS = ['numar', 'suma', 'medie', 'min', 'max'] as const;
export type AggregateOperation = (typeof AGGREGATE_OPERATIONS)[number];

export const PERIODS = ['zi', 'luna', 'an'] as const;
export type Period = (typeof PERIODS)[number];

export type QueryFilter = { camp: string; operator: FilterOperator; valoare?: unknown };
export type QuerySort = { camp: string; directie?: 'asc' | 'desc' };
export type QueryGroup = { camp: string; perioada?: Period };
export type QueryCalculation = { operatie: AggregateOperation; camp?: string };

type QueryArgs = {
  entitate: EntityName;
  campuri?: string[];
  filtre?: QueryFilter[];
  ordonare?: QuerySort[];
  limita?: number;
  cursor?: string;
};

type AggregateArgs = {
  entitate: EntityName;
  filtre?: QueryFilter[];
  grupare?: QueryGroup[];
  calcule?: QueryCalculation[];
};

type Row = Record<string, unknown>;
type ReadDelegate = {
  findMany(args: Record<string, unknown>): Promise<Row[]>;
  count(args: Record<string, unknown>): Promise<number>;
};

/** A dotted field name resolved through the catalog down to what it reads. */
type ResolvedPath =
  | {
      kind: 'scalar';
      name: string;
      relations: string[];
      /** Per relation hop: whether its target is soft-deleted through `deletedAt`. */
      softDeletes: boolean[];
      field: ScalarField;
      /** Whether the column itself can hold null (a missing relation is null too). */
      nullable: boolean;
    }
  | {
      kind: 'list';
      name: string;
      relations: string[];
      softDeletes: boolean[];
      field: ListField;
    };

const DATE_KINDS = new Set(['day', 'utcDay', 'timestamp']);

/** Columns that can never be null, per Prisma delegate name, read from the schema. */
const REQUIRED_COLUMNS = new Map<string, Set<string>>(
  Prisma.dmmf.datamodel.models.map((model) => [
    model.name.charAt(0).toLowerCase() + model.name.slice(1),
    new Set(
      model.fields
        .filter((field) => field.kind !== 'object' && field.isRequired)
        .map((field) => field.name),
    ),
  ]),
);

/** Models whose rows are hidden by `deletedAt` rather than removed. */
const SOFT_DELETED_MODELS = new Set(
  Prisma.dmmf.datamodel.models
    .filter((model) => model.fields.some((field) => field.name === 'deletedAt'))
    .map((model) => model.name.charAt(0).toLowerCase() + model.name.slice(1)),
);

function isNullable(model: ReadableModel, column: string): boolean {
  return !REQUIRED_COLUMNS.get(model)?.has(column);
}
const NUMBER_KINDS = new Set(['int', 'float']);

/** Wraps `inner` in one nested object per relation: ['person'] → { person: inner }. */
function nest(relations: string[], inner: Record<string, unknown>): Record<string, unknown> {
  return relations.reduceRight<Record<string, unknown>>(
    (acc, relation) => ({ [relation]: acc }),
    inner,
  );
}

/**
 * Same as `nest`, for a filter: a soft-deleted row along the way never
 * matches, as if the relation were empty.
 */
function nestWhere(
  relations: string[],
  softDeletes: boolean[],
  inner: Record<string, unknown>,
): Record<string, unknown> {
  return relations.reduceRight<Record<string, unknown>>(
    (acc, relation, index) => ({
      [relation]: softDeletes[index] ? { AND: [{ deletedAt: null }, acc] } : acc,
    }),
    inner,
  );
}

/**
 * Same as `nest`, for a Prisma select: { person: { select: inner } }. A
 * soft-deleted hop also selects `deletedAt`, so `readRaw` can hide the row.
 */
function nestSelect(
  relations: string[],
  softDeletes: boolean[],
  inner: Record<string, unknown>,
): Record<string, unknown> {
  return relations.reduceRight<Record<string, unknown>>(
    (acc, relation, index) => ({
      [relation]: { select: softDeletes[index] ? { deletedAt: true, ...acc } : acc },
    }),
    inner,
  );
}

function mergeSelect(target: Record<string, unknown>, source: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(source)) {
    const existing = target[key];
    if (
      existing &&
      typeof existing === 'object' &&
      value &&
      typeof value === 'object' &&
      'select' in existing &&
      'select' in value
    ) {
      mergeSelect(
        (existing as { select: Record<string, unknown> }).select,
        (value as { select: Record<string, unknown> }).select,
      );
    } else {
      target[key] = value;
    }
  }
}

/** A value at the end of a path; a soft-deleted row along the way reads as missing. */
function readRaw(row: Row, path: ResolvedPath): unknown {
  const missing = path.kind === 'list' ? [] : null;
  let current: unknown = row;
  for (const [index, relation] of path.relations.entries()) {
    if (current === null || typeof current !== 'object') {
      return missing;
    }
    current = (current as Row)[relation];
    if (
      path.softDeletes[index] &&
      current !== null &&
      typeof current === 'object' &&
      (current as Row).deletedAt != null
    ) {
      return missing;
    }
  }
  if (current === null || typeof current !== 'object') {
    return missing;
  }
  const value = (current as Row)[path.kind === 'list' ? path.field.relation : path.field.column];
  if (path.kind === 'list') {
    const column = path.field.column;
    return Array.isArray(value) ? value.map((item: Row) => item[column]) : [];
  }
  return value ?? null;
}

/** The calendar day of a moment, in Romanian time. */
function romanianDayKey(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ROMANIAN_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Minutes Romanian time is ahead of UTC at `date`. */
function romanianOffsetMinutes(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ROMANIAN_TIME_ZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  const asUtc = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return Math.round((asUtc - date.getTime()) / 60_000);
}

function addDays(dayKey: string, days: number): string {
  const [year, month, dayOfMonth] = dayKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, dayOfMonth + days));
  return date.toISOString().slice(0, 10);
}

/** Where a calendar day starts, in the way the field stores days. */
function startOfDay(kind: ScalarField['kind'], dayKey: string): Date {
  if (kind === 'day') {
    return parseWorkDateString(dayKey);
  }
  const utcMidnight = new Date(`${dayKey}T00:00:00.000Z`);
  if (kind === 'utcDay') {
    return utcMidnight;
  }
  return new Date(utcMidnight.getTime() - romanianOffsetMinutes(utcMidnight) * 60_000);
}

function formatValue(field: ScalarField, value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    if (field.kind === 'day') {
      return workDateToDayKey(value);
    }
    if (field.kind === 'utcDay') {
      return value.toISOString().slice(0, 10);
    }
    return value.toISOString();
  }
  return value;
}

/** The day a date value falls on, in the way the field stores days. */
function dayKeyOf(field: ScalarField, value: Date): string {
  if (field.kind === 'day') {
    return workDateToDayKey(value);
  }
  if (field.kind === 'utcDay') {
    return value.toISOString().slice(0, 10);
  }
  return romanianDayKey(value);
}

function roundNumber(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function compareKeys(a: unknown, b: unknown): number {
  if (a === b) {
    return 0;
  }
  if (a === null || a === undefined) {
    return 1;
  }
  if (b === null || b === undefined) {
    return -1;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b;
  }
  return String(a).localeCompare(String(b), 'ro');
}

/**
 * The generic read tools: any entity and field the catalog lists, with
 * filters, sorting, paging and in-memory aggregation. Every Prisma argument is
 * built from catalog entries, never from caller text, so nothing outside the
 * catalog can be selected, filtered or sorted on.
 */
@Injectable()
export class McpQueryService {
  constructor(private readonly prisma: PrismaService) {}

  describe(entityName?: EntityName): McpToolData {
    if (!entityName) {
      const entities = ENTITY_NAMES.map((name) => ({
        entitate: name,
        descriere: CATALOG[name].description,
        campuri: Object.keys(CATALOG[name].fields),
      }));
      return { rowCount: entities.length, payload: { entitati: entities } };
    }

    const entity = CATALOG[entityName];
    const fields = Object.entries(entity.fields).map(([name, field]) => {
      if (field.kind === 'relation') {
        return {
          camp: name,
          tip: 'relatie',
          entitate: field.entity,
          descriere: `${field.description} Câmpurile ei se cer ca „${name}.<camp>”.`,
        };
      }
      if (field.kind === 'list') {
        return { camp: name, tip: 'lista', descriere: field.description };
      }
      return {
        camp: name,
        tip: this.kindLabel(field),
        ...(field.values ? { valori: field.values } : {}),
        descriere: field.description,
      };
    });
    return {
      rowCount: fields.length,
      payload: { entitate: entityName, descriere: entity.description, campuri: fields },
    };
  }

  async query(args: QueryArgs): Promise<McpToolData> {
    const entity = CATALOG[args.entitate];
    const offset = this.parseCursor(args.cursor);
    const limit = args.limita ?? QUERY_DEFAULT_LIMIT;

    const fieldNames =
      args.campuri && args.campuri.length > 0
        ? args.campuri
        : Object.entries(entity.fields)
            .filter(([, field]) => field.kind !== 'relation')
            .map(([name]) => name);
    const paths = [...new Set(fieldNames)].map((name) => this.resolve(args.entitate, name));
    const where = this.buildWhere(args.entitate, args.filtre ?? []);
    const orderBy = this.buildOrder(args.entitate, args.ordonare ?? []);

    const delegate = this.delegate(entity);
    const [rows, total] = await Promise.all([
      delegate.findMany({
        where,
        orderBy,
        skip: offset,
        take: limit + 1,
        select: this.buildSelect(paths),
        relationLoadStrategy: 'join',
      }),
      delegate.count({ where }),
    ]);
    const page = rows.slice(0, limit);

    return {
      rowCount: page.length,
      payload: {
        entitate: args.entitate,
        coloane: paths.map((path) => path.name),
        randuri: page.map((row) => paths.map((path) => this.output(row, path))),
        total,
        next_cursor: rows.length > limit ? String(offset + limit) : null,
      },
    };
  }

  async aggregate(args: AggregateArgs): Promise<McpToolData> {
    const groups = (args.grupare ?? []).map((group) => {
      const path = this.resolveScalar(args.entitate, group.camp, 'grupare');
      if (path.field.kind === 'json') {
        throw new McpToolInputError(`Nu se poate grupa după „${group.camp}”.`);
      }
      if (group.perioada && !DATE_KINDS.has(path.field.kind)) {
        throw new McpToolInputError(
          `„perioada” merge doar pe câmpuri de tip dată, nu pe „${group.camp}”.`,
        );
      }
      return { path, period: group.perioada };
    });
    const calculations = (
      args.calcule && args.calcule.length > 0 ? args.calcule : [{ operatie: 'numar' as const }]
    ).map((calculation) => {
      if (!calculation.camp) {
        if (calculation.operatie !== 'numar') {
          throw new McpToolInputError(`„${calculation.operatie}” are nevoie de un câmp.`);
        }
        return { operation: calculation.operatie, path: null, column: 'numar' };
      }
      const path = this.resolveScalar(args.entitate, calculation.camp, 'calcul');
      const isNumber = NUMBER_KINDS.has(path.field.kind);
      const isDate = DATE_KINDS.has(path.field.kind);
      if ((calculation.operatie === 'suma' || calculation.operatie === 'medie') && !isNumber) {
        throw new McpToolInputError(`„${calculation.operatie}” merge doar pe câmpuri numerice.`);
      }
      if (
        (calculation.operatie === 'min' || calculation.operatie === 'max') &&
        !isNumber &&
        !isDate
      ) {
        throw new McpToolInputError(`„${calculation.operatie}” merge doar pe numere sau date.`);
      }
      return {
        operation: calculation.operatie,
        path,
        column: `${calculation.operatie}_${calculation.camp.replace(/\./g, '_')}`,
      };
    });

    const entity = CATALOG[args.entitate];
    const paths = [
      ...groups.map((group) => group.path),
      ...calculations.flatMap((calculation) => (calculation.path ? [calculation.path] : [])),
    ];
    const rows = await this.delegate(entity).findMany({
      where: this.buildWhere(args.entitate, args.filtre ?? []),
      orderBy: this.buildOrder(args.entitate, []),
      take: AGGREGATE_MAX_ROWS + 1,
      select: paths.length > 0 ? this.buildSelect(paths) : this.uniqueSelect(entity),
      relationLoadStrategy: 'join',
    });
    if (rows.length > AGGREGATE_MAX_ROWS) {
      throw new McpToolInputError(
        `Filtrele selectează peste ${AGGREGATE_MAX_ROWS} de rânduri. Restrânge-le (de ex. un interval mai scurt).`,
      );
    }

    type Bucket = { keys: unknown[]; rows: Row[] };
    const buckets = new Map<string, Bucket>();
    for (const row of rows) {
      const keys = groups.map((group) => this.groupKey(row, group.path, group.period));
      const id = JSON.stringify(keys);
      const bucket = buckets.get(id);
      if (bucket) {
        bucket.rows.push(row);
      } else {
        buckets.set(id, { keys, rows: [row] });
      }
    }
    if (buckets.size > AGGREGATE_MAX_GROUPS) {
      throw new McpToolInputError(
        `Rezultă peste ${AGGREGATE_MAX_GROUPS} de grupuri. Grupează după mai puține câmpuri sau restrânge filtrele.`,
      );
    }

    const result = [...buckets.values()]
      .sort((a, b) => {
        for (let index = 0; index < a.keys.length; index += 1) {
          const order = compareKeys(a.keys[index], b.keys[index]);
          if (order !== 0) {
            return order;
          }
        }
        return 0;
      })
      .map((bucket) => [
        ...bucket.keys,
        ...calculations.map((calculation) =>
          this.calculate(bucket.rows, calculation.operation, calculation.path),
        ),
      ]);

    return {
      rowCount: result.length,
      payload: {
        entitate: args.entitate,
        coloane: [
          ...groups.map((group) =>
            group.period ? `${group.path.name}:${group.period}` : group.path.name,
          ),
          ...calculations.map((calculation) => calculation.column),
        ],
        randuri: result,
        randuri_analizate: rows.length,
      },
    };
  }

  private kindLabel(field: ScalarField): string {
    switch (field.kind) {
      case 'string':
        return 'text';
      case 'int':
        return 'numar_intreg';
      case 'float':
        return 'numar';
      case 'boolean':
        return 'da_nu';
      case 'enum':
        return 'valoare_din_lista';
      case 'day':
      case 'utcDay':
        return 'zi (AAAA-LL-ZZ)';
      case 'timestamp':
        return 'moment (ISO-8601, UTC)';
      case 'json':
        return 'json';
    }
  }

  private delegate(entity: CatalogEntity): ReadDelegate {
    return this.prisma[entity.model] as unknown as ReadDelegate;
  }

  private parseCursor(cursor: string | undefined): number {
    if (cursor === undefined) {
      return 0;
    }
    if (!/^\d{1,9}$/.test(cursor) || Number(cursor) > MAX_CURSOR) {
      throw new McpToolInputError('Cursor invalid.');
    }
    return Number.parseInt(cursor, 10);
  }

  private resolve(entityName: EntityName, name: string): ResolvedPath {
    const segments = name.split('.');
    if (segments.length > MAX_RELATION_DEPTH + 1 || segments.some((segment) => !segment)) {
      throw new McpToolInputError(`Câmp invalid: „${name}”.`);
    }
    const relations: string[] = [];
    const softDeletes: boolean[] = [];
    let current = entityName;
    for (const [index, segment] of segments.entries()) {
      const field = Object.hasOwn(CATALOG[current].fields, segment)
        ? CATALOG[current].fields[segment]
        : undefined;
      if (!field) {
        throw new McpToolInputError(
          `„${segment}” nu este un câmp al entității „${current}”. Vezi structura_date.`,
        );
      }
      const isLast = index === segments.length - 1;
      if (field.kind === 'relation') {
        if (isLast) {
          throw new McpToolInputError(
            `„${name}” este o relație; cere un câmp al ei, de ex. „${name}.id”.`,
          );
        }
        relations.push(field.relation);
        softDeletes.push(SOFT_DELETED_MODELS.has(CATALOG[field.entity].model));
        current = field.entity;
        continue;
      }
      if (!isLast) {
        throw new McpToolInputError(`„${segment}” nu este o relație, deci nu are câmpuri.`);
      }
      return field.kind === 'list'
        ? { kind: 'list', name, relations, softDeletes, field }
        : {
            kind: 'scalar',
            name,
            relations,
            softDeletes,
            field,
            nullable: isNullable(CATALOG[current].model, field.column),
          };
    }
    throw new McpToolInputError(`Câmp invalid: „${name}”.`);
  }

  private resolveScalar(
    entityName: EntityName,
    name: string,
    use: 'filtru' | 'ordonare' | 'grupare' | 'calcul',
  ): Extract<ResolvedPath, { kind: 'scalar' }> {
    const path = this.resolve(entityName, name);
    if (path.kind === 'list') {
      throw new McpToolInputError(`„${name}” este o listă și nu poate fi folosit la ${use}.`);
    }
    return path;
  }

  private buildSelect(paths: ResolvedPath[]): Record<string, unknown> {
    const select: Record<string, unknown> = {};
    for (const path of paths) {
      const leaf =
        path.kind === 'list'
          ? {
              [path.field.relation]: {
                select: { [path.field.column]: true },
                ...(path.field.where ? { where: path.field.where } : {}),
                orderBy: { [path.field.column]: 'asc' },
              },
            }
          : { [path.field.column]: true };
      mergeSelect(select, nestSelect(path.relations, path.softDeletes, leaf));
    }
    return select;
  }

  private uniqueSelect(entity: CatalogEntity): Record<string, unknown> {
    return Object.fromEntries(entity.uniqueOrder.map((column) => [column, true]));
  }

  private buildOrder(entityName: EntityName, sorts: QuerySort[]): Record<string, unknown>[] {
    const orderBy = sorts.map((sort) => {
      const path = this.resolveScalar(entityName, sort.camp, 'ordonare');
      if (path.field.kind === 'json') {
        throw new McpToolInputError(`Nu se poate ordona după „${sort.camp}”.`);
      }
      return nest(path.relations, { [path.field.column]: sort.directie ?? 'asc' });
    });
    for (const column of CATALOG[entityName].uniqueOrder) {
      orderBy.push({ [column]: 'asc' });
    }
    return orderBy;
  }

  private buildWhere(entityName: EntityName, filters: QueryFilter[]): Record<string, unknown> {
    const conditions = filters.map((filter) => {
      const path = this.resolveScalar(entityName, filter.camp, 'filtru');
      return nestWhere(
        path.relations,
        path.softDeletes,
        this.condition(path.field, path.nullable, filter),
      );
    });
    return { AND: [CATALOG[entityName].baseWhere, ...conditions] };
  }

  /** One filter as a Prisma condition on the field's column. */
  private condition(
    field: ScalarField,
    nullable: boolean,
    filter: QueryFilter,
  ): Record<string, unknown> {
    const { camp, operator, valoare } = filter;
    const column = field.column;
    const allowed = this.operatorsFor(field);
    if (!allowed.includes(operator)) {
      throw new McpToolInputError(
        `Operatorul „${operator}” nu merge pe „${camp}”. Merg: ${allowed.join(', ')}.`,
      );
    }

    if (operator === 'este_gol') {
      if (typeof valoare !== 'boolean') {
        throw new McpToolInputError(`„este_gol” cere valoare true sau false („${camp}”).`);
      }
      if (!nullable) {
        // Never empty: `OR: []` matches no row, `{}` matches every row.
        return valoare ? { OR: [] } : {};
      }
      return valoare ? { [column]: null } : { NOT: { [column]: null } };
    }

    if (DATE_KINDS.has(field.kind)) {
      return this.dateCondition(field, nullable, filter);
    }

    if (operator === 'in' || operator === 'nu_in') {
      if (!Array.isArray(valoare) || valoare.length === 0 || valoare.length > 500) {
        throw new McpToolInputError(`„${operator}” cere o listă de 1–500 de valori („${camp}”).`);
      }
      const values = valoare.map((item) => this.scalarValue(field, camp, item));
      return { [column]: operator === 'in' ? { in: values } : { notIn: values } };
    }

    const value = this.scalarValue(field, camp, valoare);
    switch (operator) {
      case 'egal':
        return { [column]: value };
      case 'diferit':
        // Prisma's `not` leaves out nulls too; keep them, as "different" means.
        return nullable
          ? { OR: [{ [column]: { not: value } }, { [column]: null }] }
          : { [column]: { not: value } };
      case 'mai_mic':
        return { [column]: { lt: value } };
      case 'mai_mic_sau_egal':
        return { [column]: { lte: value } };
      case 'mai_mare':
        return { [column]: { gt: value } };
      case 'mai_mare_sau_egal':
        return { [column]: { gte: value } };
      case 'contine':
        return { [column]: { contains: value, mode: 'insensitive' } };
      case 'incepe_cu':
        return { [column]: { startsWith: value, mode: 'insensitive' } };
      default:
        throw new McpToolInputError(`Operator necunoscut: „${operator}”.`);
    }
  }

  private operatorsFor(field: ScalarField): FilterOperator[] {
    switch (field.kind) {
      case 'string':
        return ['egal', 'diferit', 'in', 'nu_in', 'contine', 'incepe_cu', 'este_gol'];
      case 'int':
      case 'float':
      case 'day':
      case 'utcDay':
      case 'timestamp':
        return [
          'egal',
          'diferit',
          'mai_mic',
          'mai_mic_sau_egal',
          'mai_mare',
          'mai_mare_sau_egal',
          'in',
          'nu_in',
          'este_gol',
        ].filter(
          (operator) => NUMBER_KINDS.has(field.kind) || (operator !== 'in' && operator !== 'nu_in'),
        ) as FilterOperator[];
      case 'boolean':
        return ['egal', 'diferit', 'este_gol'];
      case 'enum':
        return ['egal', 'diferit', 'in', 'nu_in', 'este_gol'];
      case 'json':
        return [];
    }
  }

  private scalarValue(field: ScalarField, camp: string, value: unknown): unknown {
    switch (field.kind) {
      case 'string':
        if (typeof value !== 'string') {
          throw new McpToolInputError(`„${camp}” cere un text.`);
        }
        return value;
      case 'int':
        if (typeof value !== 'number' || !Number.isInteger(value)) {
          throw new McpToolInputError(`„${camp}” cere un număr întreg.`);
        }
        return value;
      case 'float':
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new McpToolInputError(`„${camp}” cere un număr.`);
        }
        return value;
      case 'boolean':
        if (typeof value !== 'boolean') {
          throw new McpToolInputError(`„${camp}” cere true sau false.`);
        }
        return value;
      case 'enum':
        if (typeof value !== 'string' || !field.values?.includes(value)) {
          throw new McpToolInputError(
            `„${camp}” acceptă doar: ${(field.values ?? []).join(', ')}.`,
          );
        }
        return value;
      default:
        throw new McpToolInputError(`Nu se poate filtra după „${camp}”.`);
    }
  }

  /**
   * A day compares as the whole day: "egal 2026-11-03" is every moment of it.
   * Timestamps also accept a full ISO-8601 moment, compared exactly.
   */
  private dateCondition(
    field: ScalarField,
    nullable: boolean,
    filter: QueryFilter,
  ): Record<string, unknown> {
    const { camp, operator, valoare } = filter;
    const column = field.column;
    if (typeof valoare !== 'string') {
      throw new McpToolInputError(`„${camp}” cere o dată AAAA-LL-ZZ.`);
    }

    if (!isCalendarDateString(valoare)) {
      const moment = new Date(valoare);
      if (
        field.kind !== 'timestamp' ||
        !/^\d{4}-\d{2}-\d{2}T/.test(valoare) ||
        Number.isNaN(moment.getTime())
      ) {
        throw new McpToolInputError(
          field.kind === 'timestamp'
            ? `„${camp}” cere o dată AAAA-LL-ZZ sau un moment ISO-8601.`
            : `„${camp}” cere o dată AAAA-LL-ZZ.`,
        );
      }
      const exact: Record<FilterOperator, unknown> = {
        egal: moment,
        diferit: { not: moment },
        mai_mic: { lt: moment },
        mai_mic_sau_egal: { lte: moment },
        mai_mare: { gt: moment },
        mai_mare_sau_egal: { gte: moment },
      } as Record<FilterOperator, unknown>;
      return { [column]: exact[operator] };
    }

    const start = startOfDay(field.kind, valoare);
    const next = startOfDay(field.kind, addDays(valoare, 1));
    switch (operator) {
      case 'egal':
        return { [column]: { gte: start, lt: next } };
      case 'diferit':
        return {
          OR: [
            { [column]: { lt: start } },
            { [column]: { gte: next } },
            ...(nullable ? [{ [column]: null }] : []),
          ],
        };
      case 'mai_mic':
        return { [column]: { lt: start } };
      case 'mai_mic_sau_egal':
        return { [column]: { lt: next } };
      case 'mai_mare':
        return { [column]: { gte: next } };
      case 'mai_mare_sau_egal':
        return { [column]: { gte: start } };
      default:
        throw new McpToolInputError(`Operatorul „${operator}” nu merge pe „${camp}”.`);
    }
  }

  private output(row: Row, path: ResolvedPath): unknown {
    const raw = readRaw(row, path);
    return path.kind === 'list' ? raw : formatValue(path.field, raw);
  }

  private groupKey(
    row: Row,
    path: Extract<ResolvedPath, { kind: 'scalar' }>,
    period: Period | undefined,
  ): unknown {
    const raw = readRaw(row, path);
    if (!(raw instanceof Date)) {
      return raw;
    }
    const dayKey = dayKeyOf(path.field, raw);
    if (period === 'luna') {
      return dayKey.slice(0, 7);
    }
    if (period === 'an') {
      return dayKey.slice(0, 4);
    }
    return period === 'zi' || path.field.kind !== 'timestamp' ? dayKey : raw.toISOString();
  }

  private calculate(
    rows: Row[],
    operation: AggregateOperation,
    path: Extract<ResolvedPath, { kind: 'scalar' }> | null,
  ): unknown {
    if (!path) {
      return rows.length;
    }
    const values = rows.map((row) => readRaw(row, path)).filter((value) => value !== null);
    if (operation === 'numar') {
      return values.length;
    }
    if (values.length === 0) {
      return operation === 'suma' ? 0 : null;
    }
    if (values[0] instanceof Date) {
      const times = (values as Date[]).map((value) => value.getTime());
      const pick =
        operation === 'min'
          ? times.reduce((min, time) => Math.min(min, time), Infinity)
          : times.reduce((max, time) => Math.max(max, time), -Infinity);
      return formatValue(path.field, new Date(pick));
    }
    const numbers = values as number[];
    switch (operation) {
      case 'suma':
        return roundNumber(numbers.reduce((sum, value) => sum + value, 0));
      case 'medie':
        return roundNumber(numbers.reduce((sum, value) => sum + value, 0) / numbers.length);
      case 'min':
        return numbers.reduce((min, value) => Math.min(min, value), Infinity);
      case 'max':
        return numbers.reduce((max, value) => Math.max(max, value), -Infinity);
    }
  }
}
