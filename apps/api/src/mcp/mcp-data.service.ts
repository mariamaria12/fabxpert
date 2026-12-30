import { Injectable } from '@nestjs/common';
import { LeaveStatus, ProjectStatus } from '@prisma/client';
import { countInclusiveLeaveDays } from '@fabxpert/shared/leaveDays';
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

export const PROJECT_PAGE_SIZE = 100;
export const ASSEMBLY_PAGE_SIZE = 100;
export const TIMESHEET_PAGE_SIZE = 300;
export const MAX_TIMESHEET_RANGE_DAYS = 92;
export const LEAVE_PAGE_SIZE = 300;
export const MAX_LEAVE_RANGE_DAYS = 366;

/** A problem with what the caller sent; its message is shown to the caller. */
export class McpToolInputError extends Error {}

export type McpToolData = { payload: Record<string, unknown>; rowCount: number };

type TickSource = 'pontaj' | 'manual';
type Tick = { day: string; source: TickSource; quantity: number };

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

/**
 * Both ends of a range of calendar days, checked. `endExclusive` is the day
 * after `to` at local midnight, so `to` itself is included.
 */
function parseDayRange(from: string, to: string, maxDays: number) {
  if (!isCalendarDateString(from) || !isCalendarDateString(to)) {
    throw new McpToolInputError('Datele trebuie să fie în formatul AAAA-LL-ZZ.');
  }
  const fromDate = parseWorkDateString(from);
  const toDate = parseWorkDateString(to);
  if (fromDate > toDate) {
    throw new McpToolInputError('„de_la” trebuie să fie înainte de „pana_la”.');
  }
  const rangeDays = Math.round((toDate.getTime() - fromDate.getTime()) / 86_400_000);
  if (rangeDays > maxDays) {
    throw new McpToolInputError(`Intervalul poate avea cel mult ${maxDays} de zile.`);
  }
  const endExclusive = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate() + 1);
  return { fromDate, endExclusive };
}

function toDateOnly(date: Date | null): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

/** Rounded down like the app shows it, so a project never reads as done early. */
function toWholePercent(percent: number | undefined): number | null {
  return percent === undefined ? null : Math.floor(percent);
}

/** One activity's ticks on one assembly, summed per day and source. */
function summarizeTicks(ticks: Tick[]) {
  const perDay = new Map<string, Tick>();
  for (const tick of ticks) {
    const key = `${tick.day}|${tick.source}`;
    const existing = perDay.get(key);
    if (existing) {
      existing.quantity += tick.quantity;
    } else {
      perDay.set(key, { ...tick });
    }
  }
  const days = [...perDay.values()].sort(
    (a, b) => a.day.localeCompare(b.day) || a.source.localeCompare(b.source),
  );

  return {
    cantitate_facuta: ticks.reduce((sum, tick) => sum + tick.quantity, 0),
    din_care_manual: ticks
      .filter((tick) => tick.source === 'manual')
      .reduce((sum, tick) => sum + tick.quantity, 0),
    bifari: days.map((tick) => ({ data: tick.day, cantitate: tick.quantity, sursa: tick.source })),
  };
}

/**
 * The queries behind the MCP tools. Every result is built field by field: a
 * column reaches Claude only if it is named here, so nothing private can ride
 * along on a reused DTO. Read-only.
 */
@Injectable()
export class McpDataService {
  constructor(private readonly prisma: PrismaService) {}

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
        isInternal: true,
        isOnSite: true,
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
          intern: row.isInternal,
          pe_santier: row.isOnSite,
          progres_procent: toWholePercent(progress.get(row.id)),
          nr_ansamble: row._count.assemblies,
          ansamble_fara_greutate: withoutWeightByProject.get(row.id) ?? 0,
        })),
        next_cursor: nextCursor(offset, PROJECT_PAGE_SIZE, rows.length > PROJECT_PAGE_SIZE),
      },
    };
  }

  async listProjectAssemblies(code: string, cursor?: string): Promise<McpToolData> {
    const offset = parseCursor(cursor);

    const project = await this.prisma.project.findFirst({
      where: { code, ...notDeleted() },
      select: { id: true, code: true, name: true },
    });
    if (!project) {
      throw new McpToolInputError('Nu există niciun proiect cu acest cod.');
    }

    const [tracked, untrackedByProject] = await Promise.all([
      this.prisma.activity.findMany({
        where: { tracksAssemblies: true, isActive: true, ...notDeleted() },
        select: { id: true, name: true },
      }),
      loadUntrackedActivityIds(this.prisma, [project.id]),
    ]);
    const untracked = new Set(untrackedByProject.get(project.id) ?? []);
    const trackedHere = tracked
      .filter((activity) => !untracked.has(activity.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'ro'));
    const trackedIds = trackedHere.map((activity) => activity.id);

    const rows = await this.prisma.projectAssembly.findMany({
      where: { projectId: project.id, ...notDeleted() },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
      skip: offset,
      take: ASSEMBLY_PAGE_SIZE + 1,
      select: {
        id: true,
        name: true,
        quantity: true,
        profile: true,
        length: true,
        weightPerPiece: true,
      },
    });
    const page = rows.slice(0, ASSEMBLY_PAGE_SIZE);
    const ticks = await this.loadTicks(
      page.map((row) => row.id),
      trackedIds,
    );

    return {
      rowCount: page.length,
      payload: {
        proiect: { cod: project.code, nume: project.name },
        activitati_urmarite: trackedHere.map((activity) => ({
          id: activity.id,
          nume: activity.name,
        })),
        ansamble: page.map((row) => ({
          marca: row.name,
          cantitate: row.quantity,
          profil: row.profile,
          lungime_mm: row.length,
          greutate_buc_kg: row.weightPerPiece,
          // Only the activities with something done; a missing one means zero.
          activitati: trackedHere.flatMap((activity) => {
            const activityTicks = ticks.get(`${row.id}|${activity.id}`);
            return activityTicks
              ? [
                  {
                    activitate_id: activity.id,
                    activitate: activity.name,
                    ...summarizeTicks(activityTicks),
                  },
                ]
              : [];
          }),
        })),
        next_cursor: nextCursor(offset, ASSEMBLY_PAGE_SIZE, rows.length > ASSEMBLY_PAGE_SIZE),
      },
    };
  }

  async listTimesheets(from: string, to: string, cursor?: string): Promise<McpToolData> {
    const { fromDate, endExclusive } = parseDayRange(from, to, MAX_TIMESHEET_RANGE_DAYS);
    const offset = parseCursor(cursor);

    const rows = await this.prisma.timesheet.findMany({
      where: { ...visibleTimesheetWhere(), workDate: { gte: fromDate, lt: endExclusive } },
      orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: TIMESHEET_PAGE_SIZE + 1,
      select: {
        workDate: true,
        durationMinutes: true,
        notes: true,
        person: { select: { firstName: true, lastName: true } },
        activity: { select: { name: true } },
        project: { select: { code: true } },
      },
    });
    const page = rows.slice(0, TIMESHEET_PAGE_SIZE);

    return {
      rowCount: page.length,
      payload: {
        coloane: ['data', 'persoana', 'activitate', 'cod_proiect', 'minute', 'nota'],
        randuri: page.map((row) => [
          workDateToDayKey(row.workDate),
          formatPersonName(row.person),
          row.activity?.name ?? null,
          row.project.code,
          row.durationMinutes,
          row.notes,
        ]),
        next_cursor: nextCursor(offset, TIMESHEET_PAGE_SIZE, rows.length > TIMESHEET_PAGE_SIZE),
      },
    };
  }

  /**
   * Leave requests overlapping a range of days, both ends included. Medical
   * leave is health data and never leaves FabXpert.
   */
  async listLeaveRequests(
    from: string,
    to: string,
    status: LeaveStatus | undefined,
    cursor?: string,
  ): Promise<McpToolData> {
    const { fromDate, endExclusive } = parseDayRange(from, to, MAX_LEAVE_RANGE_DAYS);
    const offset = parseCursor(cursor);

    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        ...notDeleted(),
        person: notDeleted(),
        ...(status ? { status } : {}),
        type: { not: 'MEDICAL' },
        startDate: { lt: endExclusive },
        endDate: { gte: fromDate },
      },
      orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: LEAVE_PAGE_SIZE + 1,
      select: {
        type: true,
        status: true,
        startDate: true,
        endDate: true,
        durationMinutes: true,
        reason: true,
        person: { select: { firstName: true, lastName: true } },
      },
    });
    const page = rows.slice(0, LEAVE_PAGE_SIZE);

    return {
      rowCount: page.length,
      payload: {
        coloane: [
          'persoana',
          'tip',
          'status',
          'de_la',
          'pana_la',
          'zile_lucratoare',
          'minute',
          'motiv',
        ],
        randuri: page.map((row) => [
          formatPersonName(row.person),
          row.type,
          row.status,
          workDateToDayKey(row.startDate),
          workDateToDayKey(row.endDate),
          // Leave taken in hours is not a day off; the app shows it in hours too.
          row.durationMinutes === null ? countInclusiveLeaveDays(row.startDate, row.endDate) : null,
          row.durationMinutes,
          row.reason,
        ]),
        next_cursor: nextCursor(offset, LEAVE_PAGE_SIZE, rows.length > LEAVE_PAGE_SIZE),
      },
    };
  }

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

  /**
   * Pieces done, keyed by `assemblyId|activityId`, from both sources. A
   * timesheet tick is dated by its work day; a manual one by the day it was
   * last set, the only date it has.
   */
  private async loadTicks(
    assemblyIds: string[],
    activityIds: string[],
  ): Promise<Map<string, Tick[]>> {
    const ticks = new Map<string, Tick[]>();
    if (assemblyIds.length === 0 || activityIds.length === 0) {
      return ticks;
    }

    const [logged, manual] = await Promise.all([
      this.prisma.timesheetAssembly.findMany({
        where: {
          assemblyId: { in: assemblyIds },
          activityId: { in: activityIds },
          // The same filter the app's progress uses, so the totals match.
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
        where: { assemblyId: { in: assemblyIds }, activityId: { in: activityIds } },
        select: { assemblyId: true, activityId: true, quantityDone: true, updatedAt: true },
      }),
    ]);

    const add = (assemblyId: string, activityId: string, tick: Tick) => {
      if (tick.quantity === 0) {
        return;
      }
      const key = `${assemblyId}|${activityId}`;
      const existing = ticks.get(key);
      if (existing) {
        existing.push(tick);
      } else {
        ticks.set(key, [tick]);
      }
    };
    for (const row of logged) {
      add(row.assemblyId, row.activityId, {
        day: workDateToDayKey(row.timesheet.workDate),
        source: 'pontaj',
        quantity: row.quantityDone,
      });
    }
    for (const row of manual) {
      add(row.assemblyId, row.activityId, {
        day: workDateToDayKey(row.updatedAt),
        source: 'manual',
        quantity: row.quantityDone,
      });
    }
    return ticks;
  }
}
