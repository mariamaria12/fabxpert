import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type {
  AccountingExportDto,
  AccountingTimesheetLineDto,
  AccountingTimesheetResponse,
  CreateOvertimeCorrectionInput,
  OvertimeApprovalsPendingResponse,
  OvertimeCorrectionDto,
  ReopenAccountingMonthResponse,
  ResolveAccountingDaysInput,
  ResolveAccountingDaysResponse,
  SetWeekendHoursInput,
  OvertimeBalanceDto,
  OvertimeBalancePersonDto,
  OvertimeBalancesResponse,
  OvertimeSettlementLineDto,
  OvertimeSettlementPreviewResponse,
  SettleOvertimeMonthResponse,
} from '@fabxpert/shared/dto/overtime.dto';
import {
  accountingHours,
  approvedMonthCarry,
  countSaturdaysAndHolidaysWorked,
  countSaturdaysWorked,
  dailyWorkMinutesOf,
  isMonthSettleable,
  isOvertimeLineAwaitingApproval,
  latestSettleableMonth,
  overtimeBalanceMinutes,
  overtimeDaysAvailable,
  settleOvertimeBalance,
  weekendMinutes,
  type OvertimeDay,
} from '@fabxpert/shared/overtime';
import {
  isSameWorkDate,
  isWorkingDate,
  normalizeWorkDate,
  parseWorkDateString,
  todayWorkDate,
  workDateToDayKey,
} from '@fabxpert/shared/workDate';
import {
  accountingDocumentLines,
  leaveTypeDayCode,
  PRESENT_DAY_CODE,
} from '@fabxpert/shared/accountingDocument';
import type { LeaveType } from '@fabxpert/shared/dto/leave.dto';
import type {
  HoursCategoryColumnSource,
  HoursCategoryTotals,
} from '@fabxpert/shared/hoursCategoryColumns';
import {
  splitDayByHoursCategory,
  type HoursCategoryMinutes,
} from '@fabxpert/shared/hoursCategoryDay';
import {
  buildAccountingTimesheetFilename,
  buildAccountingTimesheetXlsx,
} from './overtime-accounting-xlsx.util';
import { AuthenticatedUser } from '../auth/jwt.strategy';
import { notDeleted } from '../common/prisma/soft-delete.util';
import { PrismaService } from '../prisma/prisma.service';

const MONTH_PATTERN = /^(\d{4})-(\d{2})$/;

/**
 * External collaborators are left out of overtime for now — they are not on the
 * contractual working day the balance is measured against. Flip this to include
 * them; it is the only place the rule is applied.
 */
const INCLUDE_EXTERNAL_EMPLOYEES = false;

/**
 * First month (`YYYY-MM`) whose weekend hours are approved with the month.
 * Before it they were paid outside the app, so weekend hours alone do not put
 * anyone on an older month's approval list.
 */
const WEEKEND_APPROVAL_FROM_MONTH = '2026-10';

/**
 * First month (`YYYY-MM`) whose category hours are counted apart. Before it
 * they were ordinary work, and those months stay as they were.
 */
const HOURS_CATEGORIES_FROM_MONTH = '2027-01';

/** First day of `date`'s month, at midnight. */
function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1, 0, 0, 0, 0);
}

function startOfNextMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth() + 1, 1, 0, 0, 0, 0);
}


function formatMonth(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** Parses `YYYY-MM` into that month's first day. */
export function parseMonthString(value: string): Date {
  const match = MONTH_PATTERN.exec(value.trim());
  if (!match) {
    throw new BadRequestException('month must be YYYY-MM');
  }

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  if (month < 1 || month > 12 || year < 2000 || year > 2100) {
    throw new BadRequestException('month must be YYYY-MM');
  }

  return new Date(year, month - 1, 1, 0, 0, 0, 0);
}

type ApprovedLeave = {
  type: LeaveType;
  startDate: Date;
  endDate: Date;
  durationMinutes: number | null;
};

/** Working days in the month, holidays excluded — the norm on the pontaj. */
function workingDaysInMonth(monthStart: Date): number {
  const end = startOfNextMonth(monthStart);
  let count = 0;
  for (const cursor = new Date(monthStart); cursor < end; cursor.setDate(cursor.getDate() + 1)) {
    if (isWorkingDate(cursor)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Approved leave spread over the days it covers, keyed by day. A day already
 * paid for by leave must not also read as a short working day. A whole day
 * off is worth the person's daily norm.
 */
function leaveMinutesByDay(
  requests: ApprovedLeave[],
  dailyWorkMinutes: number,
): Map<string, number> {
  const byDay = new Map<string, number>();

  const add = (day: Date, minutes: number) => {
    const key = workDateToDayKey(day);
    byDay.set(key, (byDay.get(key) ?? 0) + minutes);
  };

  for (const request of requests) {
    if (request.durationMinutes !== null) {
      add(request.startDate, request.durationMinutes);
      continue;
    }

    const cursor = normalizeWorkDate(request.startDate);
    const end = normalizeWorkDate(request.endDate);
    while (cursor.getTime() <= end.getTime()) {
      if (isWorkingDate(cursor)) {
        add(cursor, dailyWorkMinutes);
      }
      cursor.setDate(cursor.getDate() + 1);
    }
  }

  return byDay;
}

/**
 * The leave type covering each working day, for the pontaj grid. Hours taken
 * as RECUPERARE cover their day too — it reads as present either way.
 */
function leaveTypesByDay(requests: ApprovedLeave[]): Map<string, LeaveType> {
  const byDay = new Map<string, LeaveType>();

  for (const request of requests) {
    if (request.durationMinutes !== null) {
      byDay.set(workDateToDayKey(request.startDate), request.type);
      continue;
    }

    const cursor = normalizeWorkDate(request.startDate);
    const end = normalizeWorkDate(request.endDate);
    while (cursor.getTime() <= end.getTime()) {
      if (isWorkingDate(cursor)) {
        byDay.set(workDateToDayKey(cursor), request.type);
      }
      cursor.setDate(cursor.getDate() + 1);
    }
  }

  return byDay;
}

/**
 * A logged day plus the date it fell on, so callers can bucket it by month.
 * `loggedMinutes` is what counts against the norm; `totalMinutes` also has the
 * category hours outside it, so it says whether the person was there at all.
 */
type DatedOvertimeDay = OvertimeDay & {
  workDate: Date;
  totalMinutes: number;
  hoursCategories: HoursCategoryTotals[];
};

type HoursCategoryRow = HoursCategoryColumnSource & {
  sortOrder: number;
  /** In the admin's list and active, so it has its columns even with no hours. */
  isListed: boolean;
};

type OvertimeSourceData = {
  /** Days each person logged time on, ready for the balance rule. */
  daysByPerson: Map<string, DatedOvertimeDay[]>;
  /** RECUPERARE per person per `YYYY-MM-DD` — what the balance is spent on. */
  usedByPersonDay: Map<string, Map<string, number>>;
  /** Approved leave per person per day key, for the pontaj grid. */
  leaveTypesByPersonDay: Map<string, Map<string, LeaveType>>;
  /** Norms set on the person; anyone missing here is on the default day. */
  dailyWorkMinutesByPerson: Map<string, number>;
  /** The latest balance an admin set by hand, per person. */
  correctionByPerson: Map<string, OvertimeCorrectionRow>;
  /**
   * Per person, the last month (`YYYY-MM`) approved while weekend hours still
   * went into the balance. Months up to it keep that reading; anyone missing
   * here has every month read with the weekend apart.
   */
  weekendInBalanceThroughByPerson: Map<string, string>;
  /** Weekend hours set by hand, per person per `YYYY-MM`. */
  weekendCorrectionsByPerson: Map<string, Map<string, WeekendCorrectionRow>>;
  /** Every hours category, removed ones included, in the admin's order. */
  hoursCategories: HoursCategoryRow[];
};

/** A month's weekend hours set by hand; a null column stays as logged. */
type WeekendCorrectionRow = {
  saturdayMinutes: number | null;
  sundayMinutes: number | null;
  note: string | null;
  updatedAt: Date;
  updatedBy: { person: { firstName: string; lastName: string } } | null;
};

/** A balance set by hand: it stands in for everything before `effectiveDate`. */
type OvertimeCorrectionRow = {
  id: string;
  effectiveDate: Date;
  balanceMinutes: number;
  previousBalanceMinutes: number;
  note: string | null;
  createdAt: Date;
  createdBy: { person: { firstName: string; lastName: string } } | null;
};

const CORRECTION_SELECT = {
  id: true,
  personId: true,
  effectiveDate: true,
  balanceMinutes: true,
  previousBalanceMinutes: true,
  note: true,
  createdAt: true,
  createdBy: { select: { person: { select: { firstName: true, lastName: true } } } },
} as const;

/** What one month produced for one person, before it is settled. */
type MonthActivity = {
  earnedMinutes: number;
  usedMinutes: number;
  saturdaysWorked: number;
  /** Null on a month read with the weekend in the balance. */
  saturdayMinutes: number | null;
  sundayMinutes: number | null;
  /** The two above as logged, before a correction by hand. */
  loggedSaturdayMinutes: number | null;
  loggedSundayMinutes: number | null;
  weekendCorrection: WeekendCorrectionRow | null;
  hoursCategories: HoursCategoryTotals[];
};

const NO_ACTIVITY: MonthActivity = {
  earnedMinutes: 0,
  usedMinutes: 0,
  saturdaysWorked: 0,
  saturdayMinutes: 0,
  sundayMinutes: 0,
  loggedSaturdayMinutes: 0,
  loggedSundayMinutes: 0,
  weekendCorrection: null,
  hoursCategories: [],
};

/** An approved month, read back to carry from it. */
type SettlementRow = {
  month: Date;
  carriedInMinutes: number;
  earnedMinutes: number;
  usedMinutes: number;
  paidMinutes: number;
  carriedOutMinutes: number;
  /** Weekend hours as approved; null when the approval did not record them. */
  saturdayMinutes: number | null;
  sundayMinutes: number | null;
  settledAt: Date;
};

const SETTLEMENT_SELECT = {
  month: true,
  carriedInMinutes: true,
  earnedMinutes: true,
  usedMinutes: true,
  paidMinutes: true,
  carriedOutMinutes: true,
  saturdayMinutes: true,
  sundayMinutes: true,
  settledAt: true,
} as const;

/** What a month starts from, and the approval it carries from. */
type CarryIn = {
  minutes: number;
  /** The latest approval before the month, with its hours as they stand now. */
  lastApproval: { row: SettlementRow; live: MonthActivity } | null;
};

/**
 * One line of a month's settlement. `previousApproval` is the person's
 * previous approval rewritten to carry what moved in it since it was given,
 * so approving this line takes those hours on exactly once.
 */
type SettlementLine = {
  dto: OvertimeSettlementLineDto;
  /** Written on a first approval; a month approved before keeps what it has. */
  weekendApart: boolean;
  previousApproval: {
    month: Date;
    earnedMinutes: number;
    usedMinutes: number;
    carriedOutMinutes: number;
  } | null;
};

@Injectable()
export class OvertimeService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyBalance(actor: AuthenticatedUser): Promise<OvertimeBalanceDto> {
    const personId = await this.resolveActorPersonId(actor.id);
    return this.computeBalance(personId);
  }

  async getBalanceForPerson(personId: string): Promise<OvertimeBalanceDto> {
    const person = await this.prisma.person.findFirst({
      where: { id: personId, ...notDeleted() },
      select: { id: true },
    });

    if (!person) {
      throw new NotFoundException(`Person with id ${personId} not found`);
    }

    return this.computeBalance(personId);
  }

  /**
   * This month's balance: what was carried in, plus what this month produced.
   * Everything older was settled — paid out or carried on — so it is not summed
   * again here.
   */
  async computeBalance(personId: string): Promise<OvertimeBalanceDto> {
    const [settlements, source] = await Promise.all([
      this.prisma.overtimeSettlement.findMany({
        where: { personId },
        select: SETTLEMENT_SELECT,
        orderBy: { month: 'desc' },
      }),
      this.loadOvertimeSource({ personId }),
    ]);

    const correction = source.correctionByPerson.get(personId) ?? null;
    return this.buildBalance(
      personId,
      settlements,
      this.monthlyActivity(personId, source, correction),
      dailyWorkMinutesFor(source, personId),
      correction,
    );
  }

  /**
   * The same balance for everyone, without a query per person. External
   * collaborators are left out unless INCLUDE_EXTERNAL_EMPLOYEES says otherwise.
   *
   * `month` looks back at a past month as it stands now; it defaults to the
   * current one. The timesheet scan is bounded by the earliest month still
   * unsettled on anyone, so a history that is settled up to date stays cheap
   * to read.
   */
  async computeAllBalances(month?: Date): Promise<OvertimeBalancesResponse> {
    const currentMonth = startOfMonth(new Date());
    const monthStart = month ? startOfMonth(month) : currentMonth;
    if (monthStart.getTime() > currentMonth.getTime()) {
      throw new BadRequestException('month cannot be in the future');
    }
    const monthKey = formatMonth(monthStart);

    const [persons, settlements] = await Promise.all([
      this.listPersons(),
      this.prisma.overtimeSettlement.findMany({
        where: { month: { lte: monthStart } },
        select: { personId: true, ...SETTLEMENT_SELECT },
        orderBy: { month: 'desc' },
      }),
    ]);

    const settlementsByPerson = groupBy(settlements, (row) => row.personId);
    const source = await this.loadOvertimeSource({
      ...scanFrom(persons, settlementsByPerson),
      to: startOfNextMonth(monthStart),
    });

    const rows: OvertimeBalancesResponse['rows'] = [];
    for (const person of persons) {
      // A correction made after the month did not exist then, so the month
      // reads as it was.
      const latestCorrection = source.correctionByPerson.get(person.id) ?? null;
      const correction =
        latestCorrection && formatMonth(latestCorrection.effectiveDate) > monthKey
          ? null
          : latestCorrection;
      const personSettlements = settlementsByPerson.get(person.id) ?? [];
      const balance = this.buildBalance(
        person.id,
        balanceSettlements(personSettlements, latestCorrection),
        this.monthlyActivity(person.id, source, correction),
        dailyWorkMinutesFor(source, person.id),
        correction,
        monthStart,
      );

      // Someone without an active account leaves the month once nothing in it is theirs: no
      // pontaj, no leave, no approval and nothing carried in to work back.
      const leftBehind =
        balance.carriedInMinutes !== 0 ||
        balance.earnedMinutes !== 0 ||
        balance.usedMinutes !== 0 ||
        (balance.saturdayMinutes ?? 0) + (balance.sundayMinutes ?? 0) > 0 ||
        personSettlements.some((row) => formatMonth(row.month) === monthKey);
      if (
        !hasActiveAccount(person) &&
        !leftBehind &&
        !wasPresentInMonth(source, person.id, monthKey)
      ) {
        continue;
      }

      rows.push({ person: toBalancePerson(person), balance });
    }

    return {
      hoursCategories: hoursCategoriesOf(
        source,
        monthKey,
        rows.map((row) => row.balance),
      ),
      rows,
    };
  }

  /** What settling `month` would do, without writing anything. */
  async previewSettlement(month: Date): Promise<OvertimeSettlementPreviewResponse> {
    const monthStart = startOfMonth(month);
    this.assertSettleable(monthStart);

    const lines = (await this.buildSettlementLines(monthStart, {})).map((line) => line.dto);
    const existing = await this.prisma.overtimeSettlement.count({
      where: { month: monthStart },
    });

    return {
      month: formatMonth(monthStart),
      alreadySettled: existing > 0,
      lines,
      totalPaidMinutes: sumBy(lines, (line) => line.paidMinutes),
      totalCarriedOutMinutes: sumBy(lines, (line) => line.carriedOutMinutes),
    };
  }

  /**
   * Settles one past month for everyone who has a balance, a carried-in
   * figure or weekend hours. Idempotent — settling again overwrites the row, which is how a
   * month is fixed after a backdated timesheet correction. The difference then
   * shows up in the months that follow, because they carry from here.
   */
  async settleMonth(
    month: Date,
    reserveMinutesByPerson: Record<string, number>,
    actor: AuthenticatedUser,
    personIds?: string[],
  ): Promise<SettleOvertimeMonthResponse> {
    const monthStart = startOfMonth(month);
    this.assertSettleable(monthStart);

    const settlementLines = await this.buildSettlementLines(
      monthStart,
      reserveMinutesByPerson,
      personIds,
    );
    const lines = settlementLines.map((line) => line.dto);

    await this.prisma.$transaction([
      ...settlementLines.map(({ dto: line, weekendApart }) =>
        this.prisma.overtimeSettlement.upsert({
          where: { personId_month: { personId: line.person.id, month: monthStart } },
          create: {
            personId: line.person.id,
            month: monthStart,
            carriedInMinutes: line.carriedInMinutes,
            earnedMinutes: line.earnedMinutes,
            usedMinutes: line.usedMinutes,
            paidMinutes: line.paidMinutes,
            carriedOutMinutes: line.carriedOutMinutes,
            saturdayMinutes: line.saturdayMinutes,
            sundayMinutes: line.sundayMinutes,
            weekendApart,
            settledByUserId: actor.id,
          },
          update: {
            carriedInMinutes: line.carriedInMinutes,
            earnedMinutes: line.earnedMinutes,
            usedMinutes: line.usedMinutes,
            paidMinutes: line.paidMinutes,
            carriedOutMinutes: line.carriedOutMinutes,
            saturdayMinutes: line.saturdayMinutes,
            sundayMinutes: line.sundayMinutes,
            settledAt: new Date(),
            settledByUserId: actor.id,
          },
        }),
      ),
      // What moved in the previous approval now travels in this month's
      // carry-in, so that approval carries it too — its pay stays as it was.
      ...settlementLines.flatMap(({ dto, previousApproval }) =>
        previousApproval
          ? [
              this.prisma.overtimeSettlement.update({
                where: {
                  personId_month: { personId: dto.person.id, month: previousApproval.month },
                },
                data: {
                  earnedMinutes: previousApproval.earnedMinutes,
                  usedMinutes: previousApproval.usedMinutes,
                  carriedOutMinutes: previousApproval.carriedOutMinutes,
                },
              }),
            ]
          : [],
      ),
    ]);

    return {
      month: formatMonth(monthStart),
      personsSettled: lines.length,
      totalPaidMinutes: sumBy(lines, (line) => line.paidMinutes),
      totalCarriedOutMinutes: sumBy(lines, (line) => line.carriedOutMinutes),
    };
  }

  /**
   * Sets a person's balance by hand. It replaces everything before today, a
   * month still waiting for approval included; today's hours count on top,
   * so work logged later in the day is never lost.
   */
  async createCorrection(
    input: CreateOvertimeCorrectionInput,
    actor: AuthenticatedUser,
  ): Promise<OvertimeCorrectionDto> {
    const current = await this.getBalanceForPerson(input.personId);

    const correction = await this.prisma.overtimeCorrection.create({
      data: {
        personId: input.personId,
        effectiveDate: todayWorkDate(),
        balanceMinutes: input.balanceMinutes,
        previousBalanceMinutes: current.remainingMinutes,
        note: input.note ?? null,
        createdByUserId: actor.id,
      },
      select: CORRECTION_SELECT,
    });

    return toCorrectionDto(correction);
  }

  /** Undoes a correction: the balance falls back to whatever stood before it. */
  async deleteCorrection(id: string): Promise<void> {
    const { count } = await this.prisma.overtimeCorrection.deleteMany({ where: { id } });
    if (count === 0) {
      throw new NotFoundException(`Overtime correction with id ${id} not found`);
    }
  }

  /**
   * Sets a month's "Ore sâmbătă" and "Ore duminică" for one person by hand.
   * The timesheets stay as they are: only the month's totals are replaced.
   * A null column goes back to what was logged, and both null removes the row.
   */
  async setWeekendHours(input: SetWeekendHoursInput, actor: AuthenticatedUser): Promise<void> {
    const monthStart = parseMonthString(input.month);
    if (monthStart.getTime() > startOfMonth(new Date()).getTime()) {
      throw new BadRequestException('month cannot be in the future');
    }

    const person = await this.prisma.person.findFirst({
      where: { id: input.personId, ...notDeleted() },
      select: { id: true },
    });
    if (!person) {
      throw new NotFoundException(`Person with id ${input.personId} not found`);
    }

    // Up to the last month approved with the weekend in the balance there are
    // no weekend columns: those hours were paid as overtime.
    const weekendInBalance = await this.prisma.overtimeSettlement.findFirst({
      where: { personId: input.personId, weekendApart: false, month: { gte: monthStart } },
      select: { id: true },
    });
    if (weekendInBalance) {
      throw new BadRequestException(
        'Weekend hours of this month were approved as part of the overtime balance',
      );
    }

    const key = { personId_month: { personId: input.personId, month: monthStart } };
    if (input.saturdayMinutes === null && input.sundayMinutes === null) {
      await this.prisma.overtimeWeekendCorrection.deleteMany({
        where: { personId: input.personId, month: monthStart },
      });
      return;
    }

    const data = {
      saturdayMinutes: input.saturdayMinutes,
      sundayMinutes: input.sundayMinutes,
      note: input.note || null,
      updatedByUserId: actor.id,
    };
    await this.prisma.overtimeWeekendCorrection.upsert({
      where: key,
      create: { personId: input.personId, month: monthStart, ...data },
      update: data,
    });
  }

  /**
   * How many people still wait for the open month's approval — the sidebar
   * badge. Someone whose hours moved after they were approved waits again.
   */
  async countPendingApprovals(): Promise<OvertimeApprovalsPendingResponse> {
    const monthStart = latestSettleableMonth();
    const lines = await this.buildSettlementLines(monthStart, {});

    return {
      month: formatMonth(monthStart),
      count: lines.filter(({ dto }) => isOvertimeLineAwaitingApproval(dto)).length,
    };
  }

  /**
   * The pontaj for accounting of one month: everyone, with the hours they
   * logged split into normal and approved overtime, and the day-by-day grid
   * the document is drawn from. Nothing is written here — the month closes
   * when the document is generated. Overtime only reaches this view once its
   * settlement is approved; until then the line says how much is still waiting.
   */
  async accountingTimesheet(month: Date): Promise<AccountingTimesheetResponse> {
    const monthStart = startOfMonth(month);
    const monthKey = formatMonth(monthStart);
    const settlementOpen = isMonthSettleable(monthStart);
    const nextMonth = startOfNextMonth(monthStart);

    // Office staff are not on the pontaj; external collaborators are, but
    // without a fixed number of days, so nothing counts as missing for them.
    const [persons, settledRows, source, pendingLines, exportRow, presences] = await Promise.all([
      this.listPersons({ includeExternal: true, includeOffice: false, includeAutoPresent: true }),
      this.prisma.overtimeSettlement.findMany({
        where: { month: monthStart },
        select: { personId: true, paidMinutes: true, settledAt: true },
      }),
      this.loadOvertimeSource({ from: monthStart, to: nextMonth }),
      settlementOpen ? this.buildSettlementLines(monthStart, {}) : Promise.resolve([]),
      this.findAccountingExport(monthStart),
      this.prisma.accountingPresence.findMany({
        where: { workDate: { gte: monthStart, lt: nextMonth } },
        select: { personId: true, workDate: true },
      }),
    ]);

    // Days an admin marked present by hand while generating an earlier pontaj.
    const presenceByPerson = new Map<string, Set<string>>();
    for (const row of presences) {
      const days = presenceByPerson.get(row.personId) ?? new Set<string>();
      days.add(workDateToDayKey(row.workDate));
      presenceByPerson.set(row.personId, days);
    }

    const settledByPerson = new Map(settledRows.map((row) => [row.personId, row]));
    const pendingByPerson = new Map(
      pendingLines
        .map((line) => line.dto)
        .filter(isOvertimeLineAwaitingApproval)
        .map((line) => [line.person.id, line]),
    );
    const today = todayWorkDate();

    // Someone without an active account who has nothing in the month is not on its pontaj:
    // every working day would read as missing for a person who was not there.
    // Auto-presence leaves no pontaj to go by, so those people stay through
    // the month their account was last changed — the deactivation, usually —
    // and for good if they never had one.
    const onPontaj = persons.filter(
      (person) =>
        hasActiveAccount(person) ||
        (person.autoPresence &&
          (person.user === null || monthKey <= formatMonth(person.user.updatedAt))) ||
        wasPresentInMonth(source, person.id, monthKey) ||
        settledByPerson.has(person.id) ||
        pendingByPerson.has(person.id) ||
        presenceByPerson.has(person.id),
    );

    const lines: AccountingTimesheetLineDto[] = onPontaj.map((person) => {
      const days = source.daysByPerson.get(person.id) ?? [];
      const loggedByDay = new Map(
        days.map((day) => [workDateToDayKey(day.workDate), day]),
      );
      const leaveByDay =
        source.leaveTypesByPersonDay.get(person.id) ?? new Map<string, LeaveType>();
      // The hours were worked whatever the balance was corrected to, so the
      // normal/overtime split reads them as they were logged.
      const activity = this.monthlyActivity(person.id, source, null).get(monthKey) ?? NO_ACTIVITY;
      const settled = settledByPerson.get(person.id) ?? null;
      const pending = pendingByPerson.get(person.id) ?? null;
      const isExternal = isExternalPerson(person);
      // Never logs time: present on every working day so far, unless on leave.
      const isAutoPresent = person.autoPresence;
      const markedPresent = presenceByPerson.get(person.id) ?? new Set<string>();
      const weekendInBalance = readsWeekendInBalance(source, person.id, monthKey);

      // One code per calendar day. A day off gets no code: the grid shows the
      // hours logged on it instead.
      const dayCodes: string[] = [];
      const weekendDayMinutes: number[] = [];
      const missingWorkingDays: string[] = [];
      for (
        const cursor = new Date(monthStart);
        cursor < nextMonth;
        cursor.setDate(cursor.getDate() + 1)
      ) {
        const dayKey = workDateToDayKey(cursor);
        const leave = leaveByDay.get(dayKey);
        const isPast = cursor.getTime() < today.getTime();
        const worked =
          (loggedByDay.get(dayKey)?.totalMinutes ?? 0) > 0 ||
          markedPresent.has(dayKey) ||
          (isAutoPresent && cursor.getTime() <= today.getTime());
        const isWorking = isWorkingDate(cursor);

        let code = '';
        if (leave && isWorking) {
          code = leaveTypeDayCode(leave);
        } else if (worked && isWorking) {
          code = PRESENT_DAY_CODE;
        }
        dayCodes.push(code);
        // On a month read with the weekend in the balance those hours are
        // already in the overtime: written here too, they would count twice.
        weekendDayMinutes.push(
          isWorking || weekendInBalance ? 0 : (loggedByDay.get(dayKey)?.loggedMinutes ?? 0),
        );

        if (!isExternal && !isAutoPresent && isWorking && code === '' && isPast) {
          missingWorkingDays.push(dayKey);
        }
      }

      const split = accountingHours({
        // Category hours outside the norm have their own columns.
        loggedMinutes: sumBy(days, (day) => day.loggedMinutes),
        // As logged: a weekend total corrected by hand moves no hours between
        // the weekend and the working days.
        weekendMinutes:
          (activity.loggedSaturdayMinutes ?? 0) + (activity.loggedSundayMinutes ?? 0),
        earnedMinutes: activity.earnedMinutes,
        paidMinutes: settled?.paidMinutes ?? null,
      });

      // A line waits while its settlement is missing or its hours moved since
      // the approval; a month whose approvals have not opened waits as a
      // whole, and one with nothing to settle is ready.
      const waiting = !settlementOpen || pending !== null;
      const status = exportRow ? 'EXPORTAT' : waiting ? 'IN_PREGATIRE' : 'GATA_EXPORT';

      return {
        person: toBalancePerson(person),
        isExternal,
        isAutoPresent,
        loggedMinutes: sumBy(days, (day) => day.totalMinutes),
        ...split,
        saturdaysWorked: activity.saturdaysWorked,
        saturdayMinutes: activity.saturdayMinutes,
        sundayMinutes: activity.sundayMinutes,
        hoursCategories: activity.hoursCategories,
        dayCodes,
        weekendDayMinutes,
        missingWorkingDays,
        pendingBalanceMinutes: pending
          ? pending.settledAt === null
            ? pending.balanceMinutes
            : pending.changeSinceApprovalMinutes
          : null,
        pendingWeekendHours:
          pending !== null &&
          (pending.settledAt === null
            ? (pending.saturdayMinutes ?? 0) + (pending.sundayMinutes ?? 0) > 0
            : pending.saturdayChangeSinceApprovalMinutes !== 0 ||
              pending.sundayChangeSinceApprovalMinutes !== 0),
        status,
        settledAt: settled?.settledAt.toISOString() ?? null,
      };
    });

    // The totals are the document's: external collaborators are on the lines,
    // so the app can list them apart, but they are not on what accounting gets.
    const documentLines = accountingDocumentLines(lines);
    const pending = documentLines.filter((line) => line.pendingBalanceMinutes !== null);
    const withGaps = documentLines.filter((line) => line.missingWorkingDays.length > 0);

    return {
      month: monthKey,
      settlementOpen,
      workingDays: workingDaysInMonth(monthStart),
      export: exportRow,
      hoursCategories: hoursCategoriesOf(source, monthKey, lines),
      lines,
      totals: {
        persons: documentLines.length,
        normalMinutes: sumBy(documentLines, (line) => line.normalMinutes),
        overtimeMinutes: sumBy(documentLines, (line) => line.overtimeMinutes),
        totalMinutes: sumBy(documentLines, (line) => line.totalMinutes),
        saturdayMinutes: sumBy(documentLines, (line) => line.saturdayMinutes ?? 0),
        sundayMinutes: sumBy(documentLines, (line) => line.sundayMinutes ?? 0),
        pendingCount: pending.length,
        pendingBalanceMinutes: sumBy(pending, (line) => line.pendingBalanceMinutes ?? 0),
        missingDaysPersons: withGaps.length,
        missingDays: sumBy(withGaps, (line) => line.missingWorkingDays.length),
      },
    };
  }

  /**
   * Builds the document accounting receives and closes the month behind it.
   * Generating again rebuilds the document from the pontaje as they stand and
   * refreshes the close; `reopenAccountingMonth` undoes it.
   */
  async exportAccountingDocument(
    month: Date,
    actor: AuthenticatedUser,
  ): Promise<{ buffer: Buffer; filename: string; report: AccountingTimesheetResponse }> {
    const monthStart = startOfMonth(month);

    // The month closes only once there is a document to show for it.
    const report = await this.accountingTimesheet(monthStart);
    const buffer = await buildAccountingTimesheetXlsx(report);

    await this.prisma.accountingExport.upsert({
      where: { month: monthStart },
      create: { month: monthStart, exportedByUserId: actor.id },
      update: { exportedAt: new Date(), exportedByUserId: actor.id },
    });

    return { buffer, filename: buildAccountingTimesheetFilename(report.month), report };
  }

  /**
   * Fills the days the admin decided on in the gaps dialog: "present" is an
   * X with no hours behind it, anything else is an approved single-day leave
   * written straight to the ledger so balances pick it up. A day that got a
   * pontaj or leave in the meantime is skipped, never overwritten.
   */
  async resolveAccountingDays(
    input: ResolveAccountingDaysInput,
    actor: AuthenticatedUser,
  ): Promise<ResolveAccountingDaysResponse> {
    const monthStart = parseMonthString(input.month);
    const nextMonth = startOfNextMonth(monthStart);
    let resolved = 0;
    let skipped = 0;

    for (const item of input.resolutions) {
      const workDate = parseWorkDateString(item.date);
      if (workDate < monthStart || workDate >= nextMonth || !isWorkingDate(workDate)) {
        throw new BadRequestException(`${item.date} is not a working day of ${input.month}`);
      }

      const [timesheets, leave] = await Promise.all([
        this.prisma.timesheet.count({
          where: { ...notDeleted(), personId: item.personId, workDate },
        }),
        this.prisma.leaveRequest.count({
          where: {
            ...notDeleted(),
            personId: item.personId,
            status: { in: ['IN_ASTEPTARE', 'APROBAT'] },
            startDate: { lte: workDate },
            endDate: { gte: workDate },
          },
        }),
      ]);
      if (timesheets > 0 || leave > 0) {
        skipped += 1;
        continue;
      }

      if (item.resolution === 'PRESENT') {
        await this.prisma.accountingPresence.upsert({
          where: { personId_workDate: { personId: item.personId, workDate } },
          create: { personId: item.personId, workDate, markedByUserId: actor.id },
          update: {},
        });
      } else {
        await this.prisma.leaveRequest.create({
          data: {
            personId: item.personId,
            type: item.resolution,
            startDate: workDate,
            endDate: workDate,
            status: 'APROBAT',
            reason: 'Completat la generarea pontajului pentru contabilitate',
            reviewedByUserId: actor.id,
            reviewedAt: new Date(),
          },
        });
      }
      resolved += 1;
    }

    return { resolved, skipped };
  }

  async reopenAccountingMonth(month: Date): Promise<ReopenAccountingMonthResponse> {
    const monthStart = startOfMonth(month);
    const { count } = await this.prisma.accountingExport.deleteMany({
      where: { month: monthStart },
    });

    return { month: formatMonth(monthStart), reopened: count > 0 };
  }

  private async findAccountingExport(monthStart: Date): Promise<AccountingExportDto | null> {
    const row = await this.prisma.accountingExport.findUnique({
      where: { month: monthStart },
      select: {
        exportedAt: true,
        exportedBy: { select: { person: { select: { firstName: true, lastName: true } } } },
      },
    });

    if (!row) {
      return null;
    }

    return {
      exportedAt: row.exportedAt.toISOString(),
      exportedBy: row.exportedBy?.person ?? null,
    };
  }

  private assertSettleable(monthStart: Date): void {
    if (!isMonthSettleable(monthStart)) {
      throw new BadRequestException('A month can only be settled from its last week on');
    }
  }

  /**
   * One line per person who has something to settle: a balance, a carried-in
   * figure, or hours on a Saturday, Sunday or public holiday. Everyone else is
   * skipped — a settlement row of all zeroes says nothing and would only make
   * the month look busier than it was — unless they were approved already.
   *
   * `personIds` narrows the lines to those people, so one person can be
   * approved on their own. Someone already approved keeps the reserve from
   * that approval unless `reserveMinutesByPerson` says otherwise, so a preview
   * shows what was decided and a re-approval does not silently pay it out.
   */
  private async buildSettlementLines(
    monthStart: Date,
    reserveMinutesByPerson: Record<string, number>,
    personIds?: string[],
  ): Promise<SettlementLine[]> {
    const monthKey = formatMonth(monthStart);
    const [persons, settlements, source, settledLater] = await Promise.all([
      this.listPersons(),
      this.prisma.overtimeSettlement.findMany({
        where: { month: { lte: monthStart } },
        select: { personId: true, ...SETTLEMENT_SELECT },
        orderBy: { month: 'desc' },
      }),
      this.loadOvertimeSource({ to: startOfNextMonth(monthStart) }),
      this.prisma.overtimeSettlement.groupBy({
        by: ['personId'],
        where: { month: { gt: monthStart } },
      }),
    ]);
    const settledLaterPersonIds = new Set(settledLater.map((row) => row.personId));

    // Earlier months feed the carry-in; the month itself only says who is done.
    const settlementsByPerson = groupBy(
      settlements.filter((row) => row.month.getTime() < monthStart.getTime()),
      (row) => row.personId,
    );
    const settledByPerson = new Map(
      settlements
        .filter((row) => row.month.getTime() === monthStart.getTime())
        .map((row) => [row.personId, row]),
    );
    const wanted = personIds ? new Set(personIds) : null;
    const lines: SettlementLine[] = [];

    for (const person of persons) {
      if (wanted && !wanted.has(person.id)) {
        continue;
      }

      const settled = settledByPerson.get(person.id) ?? null;

      // A month skipped while a later one was approved has nothing left: the
      // later approval carried its hours in and paid them. Approving it now
      // would pay them a second time.
      if (!settled && settledLaterPersonIds.has(person.id)) {
        continue;
      }

      // A correction made after this month replaced its balance: only its
      // weekend hours are left to approve. A month approved before the
      // correction stays as it was.
      const latestCorrection = source.correctionByPerson.get(person.id) ?? null;
      const correctedLater =
        latestCorrection !== null && formatMonth(latestCorrection.effectiveDate) > monthKey;
      const balanceReplaced =
        correctedLater && (!settled || isWeekendOnlyApproval(settled, latestCorrection));
      const correction = correctedLater ? null : latestCorrection;

      const activity = this.monthlyActivity(person.id, source, correction);
      const liveMonth = activity.get(monthKey) ?? NO_ACTIVITY;
      const month = balanceReplaced
        ? { ...liveMonth, earnedMinutes: 0, usedMinutes: 0 }
        : liveMonth;
      const carryIn: CarryIn = balanceReplaced
        ? { minutes: 0, lastApproval: null }
        : this.carriedInFor(
            balanceSettlements(settlementsByPerson.get(person.id) ?? [], latestCorrection),
            activity,
            monthKey,
            correction,
          );
      const carriedInMinutes = carryIn.minutes;
      const balanceMinutes = carriedInMinutes + month.earnedMinutes - month.usedMinutes;
      const weekendHoursMinutes =
        monthKey >= WEEKEND_APPROVAL_FROM_MONTH
          ? (month.saturdayMinutes ?? 0) + (month.sundayMinutes ?? 0)
          : 0;

      // An approved line stays even once its hours came back to nothing, so
      // the change since the approval can still be seen and approved.
      if (
        !settled &&
        balanceMinutes === 0 &&
        carriedInMinutes === 0 &&
        weekendHoursMinutes === 0
      ) {
        continue;
      }

      const storedReserve = Math.max(settled?.carriedOutMinutes ?? 0, 0);
      const reserveMinutes = Math.max(reserveMinutesByPerson[person.id] ?? storedReserve, 0);
      const { paidMinutes, carriedOutMinutes } = settleOvertimeBalance(
        balanceMinutes,
        reserveMinutes,
      );

      // Hours logged or corrected after the approval move the balance away
      // from what was approved. A correction made since replaced them.
      const changeSinceApprovalMinutes =
        settled && !isSupersededBy(settled, latestCorrection)
          ? balanceMinutes -
            (settled.carriedInMinutes + settled.earnedMinutes - settled.usedMinutes)
          : 0;

      // An approval a correction replaced is closed: approving it again would
      // write back the balance the correction did away with, so its weekend
      // hours are not compared either.
      const approvedWeekend = settled && !isSupersededBy(settled, latestCorrection) ? settled : null;

      const lastApproval = correctedLater ? null : carryIn.lastApproval;
      const previousApprovalMoved =
        lastApproval !== null &&
        (lastApproval.live.earnedMinutes !== lastApproval.row.earnedMinutes ||
          lastApproval.live.usedMinutes !== lastApproval.row.usedMinutes);

      lines.push({
        dto: {
          person: toBalancePerson(person),
          carriedInMinutes,
          earnedMinutes: month.earnedMinutes,
          usedMinutes: month.usedMinutes,
          saturdaysWorked: month.saturdaysWorked,
          saturdayMinutes: month.saturdayMinutes,
          sundayMinutes: month.sundayMinutes,
          balanceMinutes,
          reserveMinutes: carriedOutMinutes > 0 ? carriedOutMinutes : 0,
          paidMinutes,
          carriedOutMinutes,
          settledAt: settled?.settledAt.toISOString() ?? null,
          approvedPaidMinutes: settled?.paidMinutes ?? null,
          changeSinceApprovalMinutes,
          saturdayChangeSinceApprovalMinutes: weekendChange(
            month.saturdayMinutes,
            approvedWeekend?.saturdayMinutes,
          ),
          sundayChangeSinceApprovalMinutes: weekendChange(
            month.sundayMinutes,
            approvedWeekend?.sundayMinutes,
          ),
        },
        weekendApart: !readsWeekendInBalance(source, person.id, monthKey),
        previousApproval:
          lastApproval && previousApprovalMoved
            ? {
                month: lastApproval.row.month,
                earnedMinutes: lastApproval.live.earnedMinutes,
                usedMinutes: lastApproval.live.usedMinutes,
                carriedOutMinutes: approvedMonthCarry(lastApproval.row, lastApproval.live),
              }
            : null,
      });
    }

    return lines;
  }

  private buildBalance(
    personId: string,
    settlements: SettlementRow[],
    activity: Map<string, MonthActivity>,
    dailyWorkMinutes: number,
    correction: OvertimeCorrectionRow | null,
    monthStart = startOfMonth(new Date()),
  ): OvertimeBalanceDto {
    const monthKey = formatMonth(monthStart);
    const month = activity.get(monthKey) ?? NO_ACTIVITY;

    // An approved month has paid part of its hours already: the person keeps
    // what the approval carried, plus whatever came after it.
    const approvedNow =
      settlements.find(
        (row) => formatMonth(row.month) === monthKey && !isSupersededBy(row, correction),
      ) ?? null;
    const carriedInMinutes = approvedNow
      ? approvedNow.carriedInMinutes
      : this.carriedInFor(settlements, activity, monthKey, correction).minutes;
    const paidMinutes = approvedNow?.paidMinutes ?? 0;
    const remainingMinutes =
      carriedInMinutes + month.earnedMinutes - month.usedMinutes - paidMinutes;

    const lastSettled = latestMonth(settlements);

    return {
      personId,
      month: monthKey,
      carriedInMinutes,
      earnedMinutes: month.earnedMinutes,
      usedMinutes: month.usedMinutes,
      saturdaysWorked: month.saturdaysWorked,
      saturdayMinutes: month.saturdayMinutes,
      sundayMinutes: month.sundayMinutes,
      loggedSaturdayMinutes: month.loggedSaturdayMinutes,
      loggedSundayMinutes: month.loggedSundayMinutes,
      weekendCorrection: month.weekendCorrection
        ? {
            note: month.weekendCorrection.note,
            updatedAt: month.weekendCorrection.updatedAt.toISOString(),
            updatedBy: month.weekendCorrection.updatedBy?.person ?? null,
          }
        : null,
      hoursCategories: month.hoursCategories,
      paidMinutes,
      remainingMinutes,
      remainingDays: overtimeDaysAvailable(Math.max(0, remainingMinutes), dailyWorkMinutes),
      settledThroughMonth: lastSettled ? formatMonth(lastSettled) : null,
      correction: correction ? toCorrectionDto(correction) : null,
    };
  }

  /**
   * What `monthKey` starts from: what the last settlement before it carried
   * on, plus every month between then and now that was never settled. A
   * settlement that was skipped costs accuracy on old data, never minutes.
   *
   * That last settlement is read with its hours as they stand now, so what
   * was logged or corrected in its month after the approval rides along
   * instead of being lost. Older settlements are taken as they were approved.
   *
   * A correction is a fresh start: settlements before it no longer count, and
   * until one is made after it, it is what the months carry from.
   */
  private carriedInFor(
    allSettlements: SettlementRow[],
    activity: Map<string, MonthActivity>,
    monthKey: string,
    correction: OvertimeCorrectionRow | null,
  ): CarryIn {
    let settlements = allSettlements.filter((row) => formatMonth(row.month) < monthKey);
    if (correction) {
      const correctionKey = formatMonth(correction.effectiveDate);
      if (correctionKey === monthKey) {
        return { minutes: correction.balanceMinutes, lastApproval: null };
      }
      if (correctionKey < monthKey) {
        settlements = settlements.filter(
          (row) => formatMonth(row.month) >= correctionKey && !isSupersededBy(row, correction),
        );
        if (settlements.length === 0) {
          return {
            minutes:
              correction.balanceMinutes +
              sumMonths(activity, (key) => key >= correctionKey && key < monthKey),
            lastApproval: null,
          };
        }
      }
    }

    const lastSettled = latestSettlement(settlements);
    if (!lastSettled) {
      return { minutes: sumMonths(activity, (key) => key < monthKey), lastApproval: null };
    }

    const lastSettledKey = formatMonth(lastSettled.month);
    const live = activity.get(lastSettledKey) ?? NO_ACTIVITY;
    return {
      minutes:
        approvedMonthCarry(lastSettled, live) +
        sumMonths(activity, (key) => key > lastSettledKey && key < monthKey),
      lastApproval: { row: lastSettled, live },
    };
  }

  /**
   * One person's timesheets and RECUPERARE, folded into a figure per month.
   * With a correction, days before it earn nothing — the correction stands in
   * for them. Weekend days and hours are counted either way: a correction sets
   * the balance, and they are no part of it.
   */
  private monthlyActivity(
    personId: string,
    source: OvertimeSourceData,
    correction: OvertimeCorrectionRow | null,
  ): Map<string, MonthActivity> {
    const byMonth = new Map<string, MonthActivity>();

    const entry = (key: string): MonthActivity => {
      const existing = byMonth.get(key);
      if (existing) {
        return existing;
      }
      const created = { ...NO_ACTIVITY };
      byMonth.set(key, created);
      return created;
    };

    const dailyWorkMinutes = dailyWorkMinutesFor(source, personId);
    const daysByMonth = groupBy(source.daysByPerson.get(personId) ?? [], (day) =>
      formatMonth(day.workDate),
    );
    const counted = (day: DatedOvertimeDay) =>
      !correction || day.workDate.getTime() >= correction.effectiveDate.getTime();
    for (const [key, days] of daysByMonth) {
      const month = entry(key);
      month.hoursCategories = sumHoursCategories(days);
      if (readsWeekendInBalance(source, personId, key)) {
        month.earnedMinutes = overtimeBalanceMinutes(days.filter(counted), dailyWorkMinutes, {
          weekendInBalance: true,
        });
        month.saturdaysWorked = countSaturdaysWorked(days);
        month.saturdayMinutes = null;
        month.sundayMinutes = null;
        month.loggedSaturdayMinutes = null;
        month.loggedSundayMinutes = null;
      } else {
        month.earnedMinutes = overtimeBalanceMinutes(days.filter(counted), dailyWorkMinutes);
        month.saturdaysWorked = countSaturdaysAndHolidaysWorked(days);
        const logged = weekendMinutes(days);
        month.saturdayMinutes = logged.saturdayMinutes;
        month.sundayMinutes = logged.sundayMinutes;
        month.loggedSaturdayMinutes = logged.saturdayMinutes;
        month.loggedSundayMinutes = logged.sundayMinutes;
      }
    }

    // Weekend hours set by hand stand in for the month's logged total. A
    // month read with the weekend in the balance has no such columns to set.
    for (const [key, weekendCorrection] of source.weekendCorrectionsByPerson.get(personId) ?? []) {
      if (readsWeekendInBalance(source, personId, key)) {
        continue;
      }
      const month = entry(key);
      month.weekendCorrection = weekendCorrection;
      month.saturdayMinutes = weekendCorrection.saturdayMinutes ?? month.saturdayMinutes;
      month.sundayMinutes = weekendCorrection.sundayMinutes ?? month.sundayMinutes;
    }

    const correctionDayKey = correction ? workDateToDayKey(correction.effectiveDate) : null;
    for (const [dayKey, minutes] of source.usedByPersonDay.get(personId) ?? []) {
      if (correctionDayKey === null || dayKey >= correctionDayKey) {
        entry(dayKey.slice(0, 7)).usedMinutes += minutes;
      }
    }

    return byMonth;
  }

  /**
   * Who a computation is about. Overtime keeps the INCLUDE_EXTERNAL_EMPLOYEES
   * default and everyone with a login; the pontaj for accounting asks for the
   * external collaborators too and leaves the office staff out. People without an
   * active account are listed: each caller drops them from the months they have
   * nothing in.
   */
  private listPersons(
    scope: {
      includeExternal?: boolean;
      includeOffice?: boolean;
      includeAutoPresent?: boolean;
    } = {},
  ) {
    const includeExternal = scope.includeExternal ?? INCLUDE_EXTERNAL_EMPLOYEES;
    const includeOffice = scope.includeOffice ?? true;
    // People on auto-presence never log time, so overtime leaves them out.
    const includeAutoPresent = scope.includeAutoPresent ?? false;

    return this.prisma.person.findMany({
      where: {
        ...notDeleted(),
        AND: [
          // Persons without a login are kept: external and office are explicit flags.
          ...(includeExternal
            ? []
            : [{ OR: [{ user: null }, { user: { angajatExtern: false } }] }]),
          // Office staff stay off the pontaj unless auto-presence puts them on it.
          ...(includeOffice
            ? []
            : [
                { OR: [{ user: null }, { user: { isOfficeUser: false } }, { autoPresence: true }] },
              ]),
          ...(includeAutoPresent ? [] : [{ autoPresence: false }]),
        ],
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        autoPresence: true,
        employeeRole: { select: { name: true } },
        user: { select: { angajatExtern: true, isActive: true, deletedAt: true, updatedAt: true } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
  }

  /**
   * The single place timesheets and leave become balance days. Every caller
   * reads the same numbers from here, so the rule can only be applied one way.
   *
   * `from`/`to` bound the timesheet scan only: leave is always read in full,
   * because it is bucketed per month afterwards.
   */
  private async loadOvertimeSource(scope: {
    personId?: string;
    from?: Date;
    to?: Date;
  }): Promise<OvertimeSourceData> {
    const personFilter = scope.personId ? { personId: scope.personId } : {};
    const workDateFilter =
      scope.from || scope.to
        ? {
            workDate: {
              ...(scope.from ? { gte: scope.from } : {}),
              ...(scope.to ? { lt: scope.to } : {}),
            },
          }
        : {};

    const [
      dailyTotals,
      approvedLeave,
      norms,
      corrections,
      weekendInBalance,
      weekendCorrections,
      categoryTotals,
      hoursCategories,
      categoryActivities,
    ] = await Promise.all([
      this.prisma.timesheet.groupBy({
        by: ['personId', 'workDate'],
        where: { ...notDeleted(), ...personFilter, ...workDateFilter },
        _sum: { durationMinutes: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: { status: 'APROBAT', ...notDeleted(), ...personFilter },
        select: {
          personId: true,
          type: true,
          startDate: true,
          endDate: true,
          durationMinutes: true,
        },
      }),
      this.prisma.person.findMany({
        where: {
          dailyWorkMinutes: { not: null },
          ...(scope.personId ? { id: scope.personId } : {}),
        },
        select: { id: true, dailyWorkMinutes: true },
      }),
      this.prisma.overtimeCorrection.findMany({
        where: personFilter,
        select: CORRECTION_SELECT,
        orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.overtimeSettlement.groupBy({
        by: ['personId'],
        where: { weekendApart: false, ...personFilter },
        _max: { month: true },
      }),
      this.prisma.overtimeWeekendCorrection.findMany({
        where: personFilter,
        select: {
          personId: true,
          month: true,
          saturdayMinutes: true,
          sundayMinutes: true,
          note: true,
          updatedAt: true,
          updatedBy: { select: { person: { select: { firstName: true, lastName: true } } } },
        },
      }),
      this.prisma.timesheet.groupBy({
        by: ['personId', 'workDate', 'activityId'],
        where: {
          ...notDeleted(),
          ...personFilter,
          activity: { hoursCategoryId: { not: null } },
          AND: [
            workDateFilter,
            { workDate: { gte: parseMonthString(HOURS_CATEGORIES_FROM_MONTH) } },
          ],
        },
        _sum: { durationMinutes: true },
      }),
      // Removed categories and activities too: hours logged on them stay theirs.
      this.prisma.hoursCategory.findMany({
        select: {
          id: true,
          name: true,
          fillsDailyNorm: true,
          sortOrder: true,
          isActive: true,
          deletedAt: true,
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.activity.findMany({
        where: { hoursCategoryId: { not: null } },
        select: { id: true, hoursCategoryId: true },
      }),
    ]);

    const categoryById = new Map(hoursCategories.map((category) => [category.id, category]));
    const categoryIdByActivity = new Map(
      categoryActivities.map((activity) => [activity.id, activity.hoursCategoryId]),
    );
    /** Per person and day, the minutes on each category. */
    const categoriesByPersonDay = new Map<string, Map<string, HoursCategoryMinutes>>();
    for (const row of categoryTotals) {
      const categoryId = row.activityId ? categoryIdByActivity.get(row.activityId) : null;
      const category = categoryId ? categoryById.get(categoryId) : undefined;
      if (!category) {
        continue;
      }
      const key = personDayKey(row.personId, row.workDate);
      const ofDay = categoriesByPersonDay.get(key) ?? new Map<string, HoursCategoryMinutes>();
      ofDay.set(category.id, {
        categoryId: category.id,
        minutes: (ofDay.get(category.id)?.minutes ?? 0) + (row._sum.durationMinutes ?? 0),
        fillsDailyNorm: category.fillsDailyNorm,
        sortOrder: category.sortOrder,
      });
      categoriesByPersonDay.set(key, ofDay);
    }

    const weekendCorrectionsByPerson = new Map<string, Map<string, WeekendCorrectionRow>>();
    for (const { personId, month, ...row } of weekendCorrections) {
      const byMonth = weekendCorrectionsByPerson.get(personId) ?? new Map();
      byMonth.set(formatMonth(month), row);
      weekendCorrectionsByPerson.set(personId, byMonth);
    }

    const weekendInBalanceThroughByPerson = new Map<string, string>();
    for (const row of weekendInBalance) {
      if (row._max.month) {
        weekendInBalanceThroughByPerson.set(row.personId, formatMonth(row._max.month));
      }
    }

    const correctionByPerson = new Map<string, OvertimeCorrectionRow>();
    for (const { personId, ...correction } of corrections) {
      if (!correctionByPerson.has(personId)) {
        correctionByPerson.set(personId, correction);
      }
    }

    const dailyWorkMinutesByPerson = new Map(
      norms.map((row) => [row.id, dailyWorkMinutesOf(row.dailyWorkMinutes)]),
    );
    const normSource = { dailyWorkMinutesByPerson };

    // Any approved leave covers a day; only RECUPERARE spends the balance.
    const leaveRequestsByPerson = new Map<string, ApprovedLeave[]>();
    const usedByPersonDay = new Map<string, Map<string, number>>();
    for (const request of approvedLeave) {
      const requests = leaveRequestsByPerson.get(request.personId) ?? [];
      requests.push(request);
      leaveRequestsByPerson.set(request.personId, requests);

      if (request.type === 'RECUPERARE') {
        const byDay = usedByPersonDay.get(request.personId) ?? new Map();
        // Hours are taken on startDate; whole days spread over the days they
        // cover, so a request crossing a month boundary lands on both months.
        const dailyWorkMinutes = dailyWorkMinutesFor(normSource, request.personId);
        for (const [dayKey, minutes] of leaveMinutesByDay([request], dailyWorkMinutes)) {
          addTo(byDay, dayKey, minutes);
        }
        usedByPersonDay.set(request.personId, byDay);
      }
    }

    const leaveDaysByPerson = new Map<string, Map<string, number>>();
    const leaveTypesByPersonDay = new Map<string, Map<string, LeaveType>>();
    for (const [personId, requests] of leaveRequestsByPerson) {
      leaveDaysByPerson.set(
        personId,
        leaveMinutesByDay(requests, dailyWorkMinutesFor(normSource, personId)),
      );
      leaveTypesByPersonDay.set(personId, leaveTypesByDay(requests));
    }

    const daysByPerson = new Map<string, DatedOvertimeDay[]>();
    for (const row of dailyTotals) {
      const leaveByDay = leaveDaysByPerson.get(row.personId);
      const days = daysByPerson.get(row.personId) ?? [];

      const totalMinutes = row._sum.durationMinutes ?? 0;
      const leaveMinutes = leaveByDay?.get(workDateToDayKey(row.workDate)) ?? 0;
      const isWorkingDay = isWorkingDate(row.workDate);
      const categories = [
        ...(categoriesByPersonDay.get(personDayKey(row.personId, row.workDate))?.values() ?? []),
      ];
      const split = splitDayByHoursCategory(
        {
          workMinutes: totalMinutes - sumBy(categories, (category) => category.minutes),
          categories,
          leaveMinutes,
          isWorkingDay,
        },
        dailyWorkMinutesFor(normSource, row.personId),
      );

      days.push({
        workDate: row.workDate,
        loggedMinutes: split.countedMinutes,
        totalMinutes,
        hoursCategories: split.categories,
        leaveMinutes,
        isWorkingDay,
        isSaturday: row.workDate.getDay() === 6,
        isSunday: row.workDate.getDay() === 0,
        isInProgress: isSameWorkDate(row.workDate),
      });
      daysByPerson.set(row.personId, days);
    }

    return {
      daysByPerson,
      usedByPersonDay,
      leaveTypesByPersonDay,
      dailyWorkMinutesByPerson,
      correctionByPerson,
      weekendInBalanceThroughByPerson,
      weekendCorrectionsByPerson,
      hoursCategories: hoursCategories.map(({ isActive, deletedAt, ...category }) => ({
        ...category,
        isListed: isActive && deletedAt === null,
      })),
    };
  }

  private async resolveActorPersonId(userId: string): Promise<string> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, ...notDeleted() },
      select: {
        personId: true,
        person: { select: { deletedAt: true } },
      },
    });

    if (!user || user.person.deletedAt !== null) {
      throw new BadRequestException('Your user account is not linked to a person');
    }

    return user.personId;
  }
}

type PersonRow = {
  id: string;
  firstName: string;
  lastName: string;
  autoPresence: boolean;
  employeeRole: { name: string } | null;
  user: {
    angajatExtern: boolean;
    isActive: boolean;
    deletedAt: Date | null;
    updatedAt: Date;
  } | null;
};

function toBalancePerson(person: PersonRow): OvertimeBalancePersonDto {
  return {
    id: person.id,
    firstName: person.firstName,
    lastName: person.lastName,
    employeeRole: person.employeeRole,
  };
}

function toCorrectionDto(correction: OvertimeCorrectionRow): OvertimeCorrectionDto {
  return {
    id: correction.id,
    effectiveDate: workDateToDayKey(correction.effectiveDate),
    balanceMinutes: correction.balanceMinutes,
    previousBalanceMinutes: correction.previousBalanceMinutes,
    note: correction.note,
    createdAt: correction.createdAt.toISOString(),
    createdBy: correction.createdBy?.person ?? null,
  };
}

/** Whether the person can sign in: no account, a deleted or a deactivated one cannot. */
function hasActiveAccount(person: PersonRow): boolean {
  return person.user !== null && person.user.isActive && person.user.deletedAt === null;
}

/** Whether the person logged time or was on approved leave in `monthKey`. */
function wasPresentInMonth(
  source: Pick<OvertimeSourceData, 'daysByPerson' | 'leaveTypesByPersonDay'>,
  personId: string,
  monthKey: string,
): boolean {
  const logged = (source.daysByPerson.get(personId) ?? []).some(
    (day) => day.totalMinutes > 0 && formatMonth(day.workDate) === monthKey,
  );
  if (logged) {
    return true;
  }
  for (const dayKey of source.leaveTypesByPersonDay.get(personId)?.keys() ?? []) {
    if (dayKey.startsWith(monthKey)) {
      return true;
    }
  }
  return false;
}

/** A person without a login is on the payroll like anyone else; external is an explicit flag. */
function isExternalPerson(person: PersonRow): boolean {
  return person.user?.angajatExtern ?? false;
}

/** A person's working day, from the norms loaded with the overtime source. */
function dailyWorkMinutesFor(
  source: Pick<OvertimeSourceData, 'dailyWorkMinutesByPerson'>,
  personId: string,
): number {
  return dailyWorkMinutesOf(source.dailyWorkMinutesByPerson.get(personId));
}

/**
 * Whether `monthKey` is read the way it was before weekend hours were counted
 * apart: true up to the person's last month approved that way, so an approved
 * month never changes under the people it was paid to.
 */
function readsWeekendInBalance(
  source: Pick<OvertimeSourceData, 'weekendInBalanceThroughByPerson'>,
  personId: string,
  monthKey: string,
): boolean {
  const through = source.weekendInBalanceThroughByPerson.get(personId);
  return through !== undefined && monthKey <= through;
}

function personDayKey(personId: string, workDate: Date): string {
  return `${personId}|${workDateToDayKey(workDate)}`;
}

/** A month's days added up per category. */
function sumHoursCategories(days: DatedOvertimeDay[]): HoursCategoryTotals[] {
  const byCategory = new Map<string, HoursCategoryTotals>();
  for (const entry of days.flatMap((day) => day.hoursCategories)) {
    const total = byCategory.get(entry.categoryId);
    byCategory.set(entry.categoryId, {
      categoryId: entry.categoryId,
      inNormMinutes: (total?.inNormMinutes ?? 0) + entry.inNormMinutes,
      outsideNormMinutes: (total?.outsideNormMinutes ?? 0) + entry.outsideNormMinutes,
    });
  }
  return [...byCategory.values()];
}

/**
 * The categories a month's tables have columns for: the active ones, plus any
 * other with hours in the month, so nothing logged goes missing. None before
 * categories were counted apart.
 */
function hoursCategoriesOf(
  source: Pick<OvertimeSourceData, 'hoursCategories'>,
  monthKey: string,
  rows: { hoursCategories: HoursCategoryTotals[] }[],
): HoursCategoryColumnSource[] {
  if (monthKey < HOURS_CATEGORIES_FROM_MONTH) {
    return [];
  }
  const used = new Set(
    rows.flatMap((row) => row.hoursCategories.map((entry) => entry.categoryId)),
  );
  return source.hoursCategories
    .filter((category) => category.isListed || used.has(category.id))
    .map(({ id, name, fillsDailyNorm }) => ({ id, name, fillsDailyNorm }));
}

function addTo(map: Map<string, number>, key: string, minutes: number): void {
  map.set(key, (map.get(key) ?? 0) + minutes);
}

function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const grouped = new Map<K, T[]>();
  for (const item of items) {
    const bucket = grouped.get(key(item)) ?? [];
    bucket.push(item);
    grouped.set(key(item), bucket);
  }
  return grouped;
}

function sumBy<T>(items: T[], value: (item: T) => number): number {
  return items.reduce((sum, item) => sum + value(item), 0);
}

function latestMonth(rows: { month: Date }[]): Date | null {
  return rows.reduce<Date | null>(
    (latest, row) => (!latest || row.month > latest ? row.month : latest),
    null,
  );
}

function latestSettlement<T extends { month: Date }>(rows: T[]): T | null {
  return rows.reduce<T | null>(
    (latest, row) => (!latest || row.month > latest.month ? row : latest),
    null,
  );
}

/** earned − used over the months `include` picks. */
function sumMonths(
  activity: Map<string, MonthActivity>,
  include: (monthKey: string) => boolean,
): number {
  let minutes = 0;
  for (const [key, month] of activity) {
    if (include(key)) {
      minutes += month.earnedMinutes - month.usedMinutes;
    }
  }
  return minutes;
}

/**
 * How far a weekend column moved since it was approved. Zero when either side
 * is missing: the approval did not record it, or the month has no such column.
 */
function weekendChange(
  liveMinutes: number | null,
  approvedMinutes: number | null | undefined,
): number {
  return liveMinutes === null || approvedMinutes === null || approvedMinutes === undefined
    ? 0
    : liveMinutes - approvedMinutes;
}

/**
 * An approval given after a later correction had already replaced the month's
 * balance: it only ever covered the weekend hours, and stays that way.
 */
function isWeekendOnlyApproval(
  settlement: SettlementRow,
  correction: OvertimeCorrectionRow | null,
): boolean {
  return (
    !isSupersededBy(settlement, correction) &&
    settlement.carriedInMinutes === 0 &&
    settlement.earnedMinutes === 0 &&
    settlement.usedMinutes === 0
  );
}

/**
 * The settlements a balance is carried from. An approval that only covered
 * weekend hours, given for a month a later correction had already replaced,
 * holds no balance: carrying from it would start that month from nothing.
 */
function balanceSettlements<T extends SettlementRow>(
  settlements: T[],
  correction: OvertimeCorrectionRow | null,
): T[] {
  if (!correction) {
    return settlements;
  }
  const correctionKey = formatMonth(correction.effectiveDate);
  return settlements.filter(
    (row) => formatMonth(row.month) >= correctionKey || !isWeekendOnlyApproval(row, correction),
  );
}

/** A balance set by hand after an approval replaces whatever that approval left. */
function isSupersededBy(
  settlement: { settledAt: Date },
  correction: OvertimeCorrectionRow | null,
): boolean {
  return correction !== null && correction.createdAt.getTime() > settlement.settledAt.getTime();
}

/**
 * How far back the timesheet scan has to reach: the earliest last-settled
 * month across everyone, which is read again for what moved in it after its
 * approval. Anyone never settled pulls it back to the beginning, because their
 * whole history still has to be recomputed.
 */
function scanFrom(
  persons: { id: string }[],
  settlementsByPerson: Map<string, SettlementRow[]>,
): { from?: Date } {
  let earliest: Date | null = null;

  for (const person of persons) {
    // An approval that holds no balance may have covered weekend hours alone,
    // and then the carry comes from the one before it: scan from that one.
    const lastSettled = latestMonth(
      (settlementsByPerson.get(person.id) ?? []).filter(
        (row) => row.carriedInMinutes !== 0 || row.earnedMinutes !== 0 || row.usedMinutes !== 0,
      ),
    );
    if (!lastSettled) {
      return {};
    }

    const start = new Date(lastSettled.getFullYear(), lastSettled.getMonth(), 1);
    if (!earliest || start < earliest) {
      earliest = start;
    }
  }

  return earliest ? { from: earliest } : {};
}
