import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AnswerLeaveCalendarInput,
  AnswerLeaveCalendarResponse,
  LeaveCalendarDto,
} from '@fabxpert/shared/dto/poll.dto';
import {
  groupLeaveDays,
  LEAVE_CALENDAR_MAX_DAYS,
  listDayKeys,
} from '@fabxpert/shared/leaveCalendar';
import { isWorkingDate, parseWorkDateString, workDateToDayKey } from '@fabxpert/shared/workDate';
import { notDeleted } from '../common/prisma/soft-delete.util';
import { LeaveService } from '../leave/leave.service';
import { PrismaService } from '../prisma/prisma.service';
import { PollService } from './poll.service';

/**
 * The leave calendar poll: an employee picks days off inside the poll's window
 * and each run of days becomes a pending ODIHNA request, linked to the poll.
 * Answering again swaps the pending ones; approved and rejected ones stay put.
 */
@Injectable()
export class PollLeaveCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly polls: PollService,
    private readonly leave: LeaveService,
  ) {}

  async getForUser(pollId: string, userId: string): Promise<LeaveCalendarDto> {
    const poll = await this.loadCalendarPoll(pollId);
    if (poll.status === 'DRAFT') {
      throw new NotFoundException(`Poll with id ${pollId} not found`);
    }
    const personId = await this.personIdOf(userId);
    return this.buildCalendar(personId, poll.window.from, poll.window.to, pollId);
  }

  /**
   * Admin preview — any person, any window. A saved poll's id marks that
   * person's answers to it as such, so they show preselected as they would on
   * the phone; an unknown id simply matches nothing.
   */
  async preview(
    personId: string,
    from: string,
    to: string,
    pollId?: string,
  ): Promise<LeaveCalendarDto> {
    if (to < from) {
      throw new BadRequestException('Calendar end must be on or after its start');
    }
    if (listDayKeys(from, to).length > LEAVE_CALENDAR_MAX_DAYS) {
      throw new BadRequestException(
        `Calendar cannot span more than ${LEAVE_CALENDAR_MAX_DAYS} days`,
      );
    }
    const person = await this.prisma.person.findFirst({
      where: { id: personId, ...notDeleted() },
      select: { id: true },
    });
    if (!person) {
      throw new NotFoundException(`Person with id ${personId} not found`);
    }
    return this.buildCalendar(personId, from, to, pollId ?? null);
  }

  async answer(
    pollId: string,
    userId: string,
    input: AnswerLeaveCalendarInput,
  ): Promise<AnswerLeaveCalendarResponse> {
    const poll = await this.loadCalendarPoll(pollId);
    this.polls.assertAcceptsAnswers(poll);
    const personId = await this.personIdOf(userId);
    const { from, to } = poll.window;

    const days = [...new Set(input.days)];
    for (const day of days) {
      if (day < from || day > to) {
        throw new BadRequestException('A picked day is outside the poll calendar');
      }
      if (!isWorkingDate(parseWorkDateString(day))) {
        throw new BadRequestException('Weekends and public holidays cannot be picked');
      }
    }

    await this.prisma.$transaction(async (tx) => {
      // Serialises answers from the same person, so two sends at once can't
      // both find nothing to replace and create the same days twice.
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${personId}))) AS locked`;

      const existing = await tx.leaveRequest.findMany({
        where: {
          personId,
          ...notDeleted(),
          status: { in: ['IN_ASTEPTARE', 'APROBAT'] },
          startDate: { lte: parseWorkDateString(to) },
          endDate: { gte: parseWorkDateString(from) },
        },
        select: { id: true, pollId: true, status: true, startDate: true, endDate: true },
      });

      const replaceable = existing.filter(
        (request) => request.pollId === pollId && request.status === 'IN_ASTEPTARE',
      );
      // Days already covered by leave that stays: approved answers to this poll
      // and anything made outside it.
      const kept = new Set<string>();
      for (const request of existing) {
        if (replaceable.includes(request)) {
          continue;
        }
        for (const day of listDayKeys(
          workDateToDayKey(request.startDate),
          workDateToDayKey(request.endDate),
        )) {
          kept.add(day);
        }
      }

      const keptFromThisPoll = new Set<string>();
      for (const request of existing) {
        if (request.pollId === pollId && request.status === 'APROBAT') {
          for (const day of listDayKeys(
            workDateToDayKey(request.startDate),
            workDateToDayKey(request.endDate),
          )) {
            keptFromThisPoll.add(day);
          }
        }
      }

      const newDays = days.filter((day) => !keptFromThisPoll.has(day));
      if (newDays.some((day) => kept.has(day))) {
        throw new ConflictException('Leave already exists for one of the picked days');
      }

      if (replaceable.length > 0) {
        await tx.leaveRequest.updateMany({
          where: { id: { in: replaceable.map((request) => request.id) } },
          data: { deletedAt: new Date() },
        });
      }

      const runs = groupLeaveDays(newDays, kept);
      if (runs.length > 0) {
        await tx.leaveRequest.createMany({
          data: runs.map((run) => ({
            personId,
            pollId,
            type: 'ODIHNA' as const,
            startDate: parseWorkDateString(run.startDate),
            endDate: parseWorkDateString(run.endDate),
            reason: poll.title,
            status: 'IN_ASTEPTARE' as const,
          })),
        });
      }
    });

    await this.polls.dismissNotificationFor(pollId, userId);

    const [updated, calendar] = await Promise.all([
      this.polls.findOne(pollId, userId, false),
      this.buildCalendar(personId, from, to, pollId),
    ]);
    return { poll: updated, calendar };
  }

  private async buildCalendar(
    personId: string,
    from: string,
    to: string,
    pollId: string | null,
  ): Promise<LeaveCalendarDto> {
    const firstYear = Number(from.slice(0, 4));
    const lastYear = Number(to.slice(0, 4));
    const years = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => firstYear + index);

    const [balances, requests] = await Promise.all([
      Promise.all(years.map((year) => this.leave.computeBalance(personId, year))),
      this.prisma.leaveRequest.findMany({
        where: {
          personId,
          ...notDeleted(),
          startDate: { lte: parseWorkDateString(to) },
          endDate: { gte: parseWorkDateString(from) },
        },
        orderBy: { startDate: 'asc' },
        select: { id: true, pollId: true, status: true, startDate: true, endDate: true },
      }),
    ]);

    return {
      from,
      to,
      balances: balances.map((balance, index) => ({
        year: years[index],
        annualLeaveDays: balance.annualLeaveDays,
        usedDays: balance.usedDays,
        remainingDays: balance.remainingDays,
      })),
      requests: requests.map((request) => ({
        id: request.id,
        startDate: workDateToDayKey(request.startDate),
        endDate: workDateToDayKey(request.endDate),
        status: request.status,
        fromThisPoll: pollId !== null && request.pollId === pollId,
      })),
    };
  }

  private async loadCalendarPoll(pollId: string) {
    const poll = await this.polls.loadPoll(pollId);
    if (poll.kind !== 'LEAVE_CALENDAR' || !poll.calendarStartsOn || !poll.calendarEndsOn) {
      throw new BadRequestException('This poll has no calendar');
    }
    return {
      ...poll,
      window: {
        from: workDateToDayKey(poll.calendarStartsOn),
        to: workDateToDayKey(poll.calendarEndsOn),
      },
    };
  }

  private async personIdOf(userId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { personId: true },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user.personId;
  }
}
