import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { LeaveStatus, LeaveType, Prisma } from '@prisma/client';
import type {
  CreateLeaveRequestInput,
  EmployeeLeaveRequestResponse,
  LeaveBalanceDto,
  LeaveBalancesResponse,
  LeaveRequestDto,
  OnLeaveResponse,
  ReviewLeaveRequestInput,
  ReviewLeaveRequestResponse,
  UpdateLeaveRequestInput,
} from '@fabxpert/shared/dto/leave.dto';
import type { TimesheetSummaryPeriod } from '@fabxpert/shared/dto/timesheet.dto';
import type { PaginatedResponse } from '@fabxpert/shared/dto/pagination.dto';
import { countInclusiveLeaveDays, leaveRequestYear } from '@fabxpert/shared/leaveDays';
import { dailyWorkMinutesOf } from '@fabxpert/shared/overtime';
import { parseWorkDateString } from '@fabxpert/shared/workDate';
import { AuthenticatedUser } from '../auth/jwt.strategy';
import { PaginationParams } from '../common/pagination/parse-pagination.util';
import { notDeleted } from '../common/prisma/soft-delete.util';
import { PrismaService } from '../prisma/prisma.service';
import { OvertimeService } from '../overtime/overtime.service';
import {
  buildLeaveRequestExportData,
  buildLeaveRequestExportDocx,
  buildLeaveRequestExportFilename,
} from './leave-request-export-docx.util';

const leaveRequestInclude = {
  person: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
    },
  },
  reviewedBy: {
    select: {
      id: true,
      email: true,
    },
  },
} satisfies Prisma.LeaveRequestInclude;

type LeaveRequestWithRelations = Prisma.LeaveRequestGetPayload<{
  include: typeof leaveRequestInclude;
}>;

export interface LeaveRequestListFilters {
  status?: LeaveStatus;
  type?: LeaveType;
  personId?: string;
  /** Only requests overlapping these calendar days, both inclusive. */
  from?: Date;
  to?: Date;
}

function toLeaveDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function toLeaveRequestDto(leaveRequest: LeaveRequestWithRelations): LeaveRequestDto {
  return {
    id: leaveRequest.id,
    person: leaveRequest.person,
    type: leaveRequest.type,
    startDate: toLeaveDateString(leaveRequest.startDate),
    endDate: toLeaveDateString(leaveRequest.endDate),
    status: leaveRequest.status,
    reason: leaveRequest.reason,
    reviewedBy: leaveRequest.reviewedBy,
    reviewedAt: leaveRequest.reviewedAt?.toISOString() ?? null,
    dayCount: countInclusiveLeaveDays(leaveRequest.startDate, leaveRequest.endDate),
    durationMinutes: leaveRequest.durationMinutes,
    createdAt: leaveRequest.createdAt.toISOString(),
  };
}

@Injectable()
export class LeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly overtimeService: OvertimeService,
  ) {}

  async create(
    actor: AuthenticatedUser,
    input: CreateLeaveRequestInput,
  ): Promise<EmployeeLeaveRequestResponse> {
    const personId = await this.resolveCreatePersonId(actor, input.personId);
    const startDate = parseWorkDateString(input.startDate);
    const endDate = parseWorkDateString(input.endDate);

    await this.assertNoOverlappingLeave(personId, startDate, endDate);
    this.assertHasWorkingLeaveDays(startDate, endDate);

    const leaveRequest = await this.prisma.leaveRequest.create({
      data: {
        personId,
        type: input.type,
        startDate,
        endDate,
        reason: input.reason,
        durationMinutes: input.durationMinutes ?? null,
        status: 'IN_ASTEPTARE',
      },
      include: leaveRequestInclude,
    });

    const balance = await this.computeBalance(personId);
    return {
      leaveRequest: toLeaveRequestDto(leaveRequest),
      balance,
    };
  }

  async findMine(
    actor: AuthenticatedUser,
    pagination: PaginationParams,
  ): Promise<PaginatedResponse<LeaveRequestDto>> {
    const personId = await this.resolveActorPersonId(actor.id);
    return this.findByPerson(personId, pagination);
  }

  async getMyBalance(actor: AuthenticatedUser): Promise<LeaveBalanceDto> {
    const personId = await this.resolveActorPersonId(actor.id);
    return this.computeBalance(personId);
  }

  async getBalanceForPerson(personId: string): Promise<LeaveBalanceDto> {
    await this.assertPersonExists(personId);
    return this.computeBalance(personId);
  }

  async findAllBalances(year = new Date().getFullYear()): Promise<LeaveBalancesResponse> {
    const yearStart = new Date(year, 0, 1, 0, 0, 0, 0);
    const yearEnd = new Date(year + 1, 0, 1, 0, 0, 0, 0);

    const [persons, approvedOdihna] = await Promise.all([
      this.prisma.person.findMany({
        // People who left keep their requests, but no longer have a balance to plan.
        where: { ...notDeleted(), user: { is: { ...notDeleted(), isActive: true } } },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          annualLeaveDays: true,
          dailyWorkMinutes: true,
          employeeRole: {
            select: { name: true },
          },
        },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          type: 'ODIHNA',
          status: 'APROBAT',
          ...notDeleted(),
          startDate: { gte: yearStart, lt: yearEnd },
        },
        select: {
          personId: true,
          startDate: true,
          endDate: true,
        },
      }),
    ]);

    const usedDaysByPerson = new Map<string, number>();
    for (const request of approvedOdihna) {
      const days = countInclusiveLeaveDays(request.startDate, request.endDate);
      usedDaysByPerson.set(
        request.personId,
        (usedDaysByPerson.get(request.personId) ?? 0) + days,
      );
    }

    return {
      year,
      rows: persons.map(({ dailyWorkMinutes, ...person }) => {
        const usedDays = usedDaysByPerson.get(person.id) ?? 0;
        return {
          person,
          balance: {
            personId: person.id,
            annualLeaveDays: person.annualLeaveDays,
            usedDays,
            remainingDays: person.annualLeaveDays - usedDays,
            dailyWorkMinutes: dailyWorkMinutesOf(dailyWorkMinutes),
          },
        };
      }),
    };
  }

  async findAll(
    pagination: PaginationParams,
    filters: LeaveRequestListFilters,
  ): Promise<PaginatedResponse<LeaveRequestDto>> {
    const { page, pageSize } = pagination;
    const where = this.buildListWhere(filters);

    const [total, rows] = await Promise.all([
      this.prisma.leaveRequest.count({ where }),
      this.prisma.leaveRequest.findMany({
        where,
        relationLoadStrategy: 'join',
        include: leaveRequestInclude,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return {
      data: rows.map(toLeaveRequestDto),
      meta: { page, pageSize, total, totalPages },
    };
  }

  /** Pending requests, as a bare number for the sidebar badge. */
  async countPending(): Promise<{ count: number }> {
    const count = await this.prisma.leaveRequest.count({
      where: this.buildListWhere({ status: 'IN_ASTEPTARE' }),
    });
    return { count };
  }

  async findOnLeave(
    period: TimesheetSummaryPeriod,
    from: Date,
    to: Date,
  ): Promise<OnLeaveResponse> {
    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        ...notDeleted(),
        status: 'APROBAT',
        startDate: { lt: to },
        endDate: { gte: from },
      },
      relationLoadStrategy: 'join',
      include: leaveRequestInclude,
      orderBy: [
        { person: { lastName: 'asc' } },
        { person: { firstName: 'asc' } },
        { startDate: 'asc' },
      ],
    });

    return {
      period,
      requests: rows.map(toLeaveRequestDto),
    };
  }

  async findOneAdmin(id: string): Promise<LeaveRequestDto> {
    const leaveRequest = await this.getLeaveRequestOrThrow(id);
    return toLeaveRequestDto(leaveRequest);
  }

  async exportDocx(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const leaveRequest = await this.getLeaveRequestOrThrow(id);

    if (actor.role === 'EMPLOYEE') {
      const personId = await this.resolveActorPersonId(actor.id);
      if (leaveRequest.personId !== personId) {
        throw new ForbiddenException('You do not have access to this leave request');
      }
    }

    if (leaveRequest.status !== 'APROBAT') {
      throw new BadRequestException(
        'Exportul este disponibil doar pentru cereri aprobate',
      );
    }

    if (leaveRequest.type !== 'ODIHNA') {
      throw new BadRequestException(
        'Exportul este disponibil doar pentru concediu de odihnă',
      );
    }

    const person = await this.prisma.person.findFirst({
      where: { id: leaveRequest.personId, ...notDeleted() },
      select: {
        firstName: true,
        lastName: true,
        employeeRole: {
          select: { name: true },
        },
      },
    });

    if (!person) {
      throw new NotFoundException(`Person with id ${leaveRequest.personId} not found`);
    }

    const balance = await this.computeBalance(
      leaveRequest.personId,
      leaveRequest.startDate.getFullYear(),
    );
    const dayCount = countInclusiveLeaveDays(
      leaveRequest.startDate,
      leaveRequest.endDate,
    );
    const exportData = buildLeaveRequestExportData({
      person,
      startDate: toLeaveDateString(leaveRequest.startDate),
      endDate: toLeaveDateString(leaveRequest.endDate),
      dayCount,
      createdAt: leaveRequest.createdAt.toISOString(),
      annualLeaveDays: balance.annualLeaveDays,
      usedDays: balance.usedDays,
    });

    return {
      buffer: buildLeaveRequestExportDocx(exportData),
      filename: buildLeaveRequestExportFilename(
        person.lastName,
        person.firstName,
        toLeaveDateString(leaveRequest.startDate),
      ),
    };
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    input: UpdateLeaveRequestInput,
  ): Promise<EmployeeLeaveRequestResponse> {
    const existing = await this.getLeaveRequestOrThrow(id);
    await this.assertCanModify(actor, existing);

    const personId = existing.personId;

    const nextStartDate =
      input.startDate !== undefined
        ? parseWorkDateString(input.startDate)
        : existing.startDate;
    const nextEndDate =
      input.endDate !== undefined
        ? parseWorkDateString(input.endDate)
        : existing.endDate;

    if (nextEndDate < nextStartDate) {
      throw new BadRequestException('endDate must be on or after startDate');
    }

    await this.assertNoOverlappingLeave(personId, nextStartDate, nextEndDate, id);
    this.assertHasWorkingLeaveDays(nextStartDate, nextEndDate);

    // Zod cannot see the stored row, so the merged result is checked here.
    const nextType = input.type ?? existing.type;
    const nextDurationMinutes =
      input.durationMinutes !== undefined ? input.durationMinutes : existing.durationMinutes;

    if (nextDurationMinutes !== null) {
      if (nextType !== 'RECUPERARE') {
        throw new BadRequestException('Only RECUPERARE can be requested in hours');
      }
      if (nextStartDate.getTime() !== nextEndDate.getTime()) {
        throw new BadRequestException('A request in hours must start and end on the same date');
      }
    }

    const leaveRequest = await this.prisma.leaveRequest.update({
      where: { id },
      data: {
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.startDate !== undefined ? { startDate: nextStartDate } : {}),
        ...(input.endDate !== undefined ? { endDate: nextEndDate } : {}),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        ...(input.durationMinutes !== undefined
          ? { durationMinutes: input.durationMinutes }
          : {}),
      },
      include: leaveRequestInclude,
    });

    const balance = await this.computeBalance(personId);
    return {
      leaveRequest: toLeaveRequestDto(leaveRequest),
      balance,
    };
  }

  async softDelete(actor: AuthenticatedUser, id: string): Promise<void> {
    const existing = await this.getLeaveRequestOrThrow(id);
    await this.assertCanModify(actor, existing);

    await this.prisma.leaveRequest.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  async review(
    actor: AuthenticatedUser,
    id: string,
    input: ReviewLeaveRequestInput,
  ): Promise<ReviewLeaveRequestResponse> {
    const existing = await this.getLeaveRequestOrThrow(id);
    const reviewedAt = new Date();

    const leaveRequest = await this.prisma.leaveRequest.update({
      where: { id },
      data: {
        status: input.status,
        reviewedByUserId: actor.id,
        reviewedAt,
      },
      include: leaveRequestInclude,
    });

    const response: ReviewLeaveRequestResponse = {
      leaveRequest: toLeaveRequestDto(leaveRequest),
    };

    if (input.status === 'APROBAT' && existing.type === 'ODIHNA') {
      // The update above already landed, so this is the balance with the
      // request in it — for the year the request is counted in.
      const balance = await this.computeBalance(
        existing.personId,
        leaveRequestYear(existing.startDate),
      );

      if (balance.remainingDays < 0) {
        response.overBalanceWarning = true;
      }
    }

    if (input.status === 'APROBAT' && existing.type === 'RECUPERARE') {
      // The update above already landed, so the balance is the post-approval one.
      const overtime = await this.overtimeService.computeBalance(existing.personId);
      if (overtime.remainingMinutes < 0) {
        response.overBalanceWarning = true;
      }
    }

    return response;
  }

  /**
   * Computes ODIHNA balance for the current calendar year (by startDate year).
   * Balance is derived from approved requests — not stored on Person.
   */
  async computeBalance(
    personId: string,
    year = new Date().getFullYear(),
  ): Promise<LeaveBalanceDto> {
    const person = await this.prisma.person.findFirst({
      where: { id: personId, ...notDeleted() },
      select: { annualLeaveDays: true, dailyWorkMinutes: true },
    });

    if (!person) {
      throw new NotFoundException(`Person with id ${personId} not found`);
    }

    const yearStart = new Date(year, 0, 1, 0, 0, 0, 0);
    const yearEnd = new Date(year + 1, 0, 1, 0, 0, 0, 0);

    const approvedOdihna = await this.prisma.leaveRequest.findMany({
      where: {
        personId,
        type: 'ODIHNA',
        status: 'APROBAT',
        ...notDeleted(),
        startDate: { gte: yearStart, lt: yearEnd },
      },
      select: {
        startDate: true,
        endDate: true,
      },
    });

    const usedDays = approvedOdihna.reduce(
      (sum, request) => sum + countInclusiveLeaveDays(request.startDate, request.endDate),
      0,
    );

    return {
      personId,
      annualLeaveDays: person.annualLeaveDays,
      usedDays,
      remainingDays: person.annualLeaveDays - usedDays,
      dailyWorkMinutes: dailyWorkMinutesOf(person.dailyWorkMinutes),
    };
  }

  private async findByPerson(
    personId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResponse<LeaveRequestDto>> {
    const { page, pageSize } = pagination;
    const where = { personId, ...notDeleted() };

    const [total, rows] = await Promise.all([
      this.prisma.leaveRequest.count({ where }),
      this.prisma.leaveRequest.findMany({
        where,
        include: leaveRequestInclude,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return {
      data: rows.map(toLeaveRequestDto),
      meta: { page, pageSize, total, totalPages },
    };
  }

  private buildListWhere(filters: LeaveRequestListFilters): Prisma.LeaveRequestWhereInput {
    return {
      ...notDeleted(),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.type ? { type: filters.type } : {}),
      ...(filters.personId ? { personId: filters.personId } : {}),
      ...(filters.to ? { startDate: { lte: filters.to } } : {}),
      ...(filters.from ? { endDate: { gte: filters.from } } : {}),
    };
  }

  private assertHasWorkingLeaveDays(startDate: Date, endDate: Date): void {
    if (countInclusiveLeaveDays(startDate, endDate) <= 0) {
      throw new BadRequestException(
        'Leave period must include at least one working day (weekends are excluded)',
      );
    }
  }

  private async assertNoOverlappingLeave(
    personId: string,
    startDate: Date,
    endDate: Date,
    excludeId?: string,
  ): Promise<void> {
    const overlapping = await this.prisma.leaveRequest.findFirst({
      where: {
        personId,
        ...notDeleted(),
        status: { in: ['IN_ASTEPTARE', 'APROBAT'] },
        ...(excludeId ? { id: { not: excludeId } } : {}),
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
      select: { id: true },
    });

    if (overlapping) {
      throw new ConflictException(
        'Există deja o cerere de concediu pentru această perioadă',
      );
    }
  }

  /**
   * Admins may correct or remove any request, including reviewed ones.
   * Everyone else only touches their own, and only while it is pending.
   */
  private async assertCanModify(
    actor: AuthenticatedUser,
    existing: LeaveRequestWithRelations,
  ): Promise<void> {
    if (actor.role === 'ADMIN') {
      return;
    }

    const personId = await this.resolveActorPersonId(actor.id);
    if (existing.personId !== personId) {
      throw new ForbiddenException('You do not have access to this leave request');
    }

    this.assertPendingForEdit(existing.status);
  }

  private assertPendingForEdit(status: LeaveStatus): void {
    if (status !== 'IN_ASTEPTARE') {
      throw new ConflictException(
        'Only pending leave requests can be edited or cancelled',
      );
    }
  }

  /**
   * Admins may file a request on behalf of someone by passing `personId`;
   * everyone else (and an admin filing their own) falls back to their person.
   */
  private async resolveCreatePersonId(
    actor: AuthenticatedUser,
    explicitPersonId?: string,
  ): Promise<string> {
    if (explicitPersonId === undefined) {
      return this.resolveActorPersonId(actor.id);
    }

    if (actor.role !== 'ADMIN') {
      throw new BadRequestException('personId must not be supplied by employees');
    }

    await this.assertPersonExists(explicitPersonId);
    return explicitPersonId;
  }

  private async resolveActorPersonId(userId: string): Promise<string> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, ...notDeleted() },
      select: {
        personId: true,
        person: {
          select: { deletedAt: true },
        },
      },
    });

    if (!user || user.person.deletedAt !== null) {
      throw new BadRequestException('Your user account is not linked to a person');
    }

    return user.personId;
  }

  private async getLeaveRequestOrThrow(id: string): Promise<LeaveRequestWithRelations> {
    const leaveRequest = await this.prisma.leaveRequest.findFirst({
      where: { id, ...notDeleted() },
      include: leaveRequestInclude,
    });

    if (!leaveRequest) {
      throw new NotFoundException(`Leave request with id ${id} not found`);
    }

    return leaveRequest;
  }

  private async assertPersonExists(personId: string): Promise<void> {
    const person = await this.prisma.person.findFirst({
      where: { id: personId, ...notDeleted() },
    });

    if (!person) {
      throw new NotFoundException(`Person with id ${personId} not found`);
    }
  }
}
