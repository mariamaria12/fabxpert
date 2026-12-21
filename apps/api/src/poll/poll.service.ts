import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CreatePollInput,
  PollDto,
  PollLeaveAnswerDto,
  PollOptionDto,
  PollVoterDto,
  UpdatePollInput,
  VotePollInput,
} from '@fabxpert/shared/dto/poll.dto';
import { parseWorkDateString, workDateToDayKey } from '@fabxpert/shared/workDate';
import { notDeleted } from '../common/prisma/soft-delete.util';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { formatPersonName } from '@fabxpert/shared/personName';
import { countInclusiveLeaveDays } from '@fabxpert/shared/leaveDays';

const pollInclude = {
  createdBy: { include: { person: true } },
  options: {
    orderBy: { position: 'asc' },
    include: { votes: { include: { user: { include: { person: true } } } } },
  },
  leaveRequests: {
    where: { deletedAt: null },
    orderBy: { startDate: 'asc' },
    include: { person: { select: { id: true, firstName: true, lastName: true } } },
  },
} satisfies Prisma.PollInclude;

type PollWithRelations = Prisma.PollGetPayload<{ include: typeof pollInclude }>;

/** Who is looking at a poll: their account, the person behind it, and whether they see names. */
interface PollViewer {
  userId: string;
  personId: string | null;
  isAdmin: boolean;
}

/**
 * Who a poll goes to, and what the answer rate counts against: active employee
 * accounts minus external collaborators (`angajatExtern`). Externals are not
 * part of team decisions.
 */
function pollAudienceWhere() {
  return {
    ...notDeleted(),
    isActive: true,
    role: 'EMPLOYEE',
    angajatExtern: false,
  } as const;
}

/** Blank description and no description mean the same thing — store null. */
function normalizeDescription(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** Answers stop at the end of the chosen day, not at its midnight. */
function endOfDay(dayKey: string): Date {
  const date = parseWorkDateString(dayKey);
  date.setHours(23, 59, 59, 999);
  return date;
}

/** Calendar fields as stored: only a leave calendar poll keeps a window. */
function calendarWindowData(input: { calendarStartsOn?: string; calendarEndsOn?: string }): {
  calendarStartsOn?: Date;
  calendarEndsOn?: Date;
} {
  return {
    ...(input.calendarStartsOn !== undefined
      ? { calendarStartsOn: parseWorkDateString(input.calendarStartsOn) }
      : {}),
    ...(input.calendarEndsOn !== undefined
      ? { calendarEndsOn: parseWorkDateString(input.calendarEndsOn) }
      : {}),
  };
}

function toVoterDto(vote: {
  userId: string;
  user: { person: { firstName: string; lastName: string } };
}): PollVoterDto {
  return {
    userId: vote.userId,
    name: formatPersonName(vote.user.person),
  };
}

@Injectable()
export class PollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
  ) {}

  /** Admin list — drafts included, newest first. */
  async findAll(currentUserId: string): Promise<PollDto[]> {
    const polls = await this.prisma.poll.findMany({
      where: notDeleted(),
      include: pollInclude,
      orderBy: { createdAt: 'desc' },
    });

    const [viewer, audience] = await Promise.all([
      this.viewerFor(currentUserId, true),
      this.loadAudience(),
    ]);
    return polls.map((poll) => this.toDto(poll, viewer, audience));
  }

  /**
   * Polls still running, answered or not. The app blocks on the unanswered ones
   * at open and keeps a banner up for the rest until they close.
   */
  async findActiveForUser(userId: string): Promise<PollDto[]> {
    // Polls go to the audience only. Anyone else — an external collaborator —
    // was never notified and is not counted, so the app must not stop them on one.
    const inAudience = await this.prisma.user.count({
      where: { id: userId, ...pollAudienceWhere() },
    });
    if (inAudience === 0) {
      return [];
    }

    const now = new Date();
    const polls = await this.prisma.poll.findMany({
      where: {
        ...notDeleted(),
        status: 'OPEN',
        OR: [{ closesAt: null }, { closesAt: { gte: now } }],
      },
      include: pollInclude,
      orderBy: { publishedAt: 'asc' },
    });

    const viewer = await this.viewerFor(userId, false);
    return polls.map((poll) => this.toDto(poll, viewer, []));
  }

  async findOne(id: string, currentUserId: string, isAdmin: boolean): Promise<PollDto> {
    const poll = await this.loadPoll(id);

    // A draft only exists for its author's eyes — to everyone else it isn't there.
    if (!isAdmin && poll.status === 'DRAFT') {
      throw new NotFoundException(`Poll with id ${id} not found`);
    }

    const [viewer, audience] = await Promise.all([
      this.viewerFor(currentUserId, isAdmin),
      isAdmin ? this.loadAudience() : Promise.resolve([]),
    ]);
    return this.toDto(poll, viewer, audience);
  }

  async create(input: CreatePollInput, createdByUserId: string): Promise<PollDto> {
    const kind = input.kind ?? 'CHOICE';
    const isCalendar = kind === 'LEAVE_CALENDAR';
    const created = await this.prisma.poll.create({
      data: {
        kind,
        title: input.title,
        description: normalizeDescription(input.description),
        allowMultiple: isCalendar ? false : (input.allowMultiple ?? false),
        closesAt: input.closesOn ? endOfDay(input.closesOn) : null,
        ...(isCalendar ? calendarWindowData(input) : {}),
        showLeaveBalance: input.showLeaveBalance ?? true,
        showPublicHolidays: input.showPublicHolidays ?? true,
        createdByUserId,
        options: {
          create: isCalendar
            ? []
            : (input.options ?? []).map((label, position) => ({ label, position })),
        },
      },
      include: pollInclude,
    });

    const [viewer, audience] = await Promise.all([
      this.viewerFor(createdByUserId, true),
      this.loadAudience(),
    ]);
    return this.toDto(created, viewer, audience);
  }

  /**
   * Text and deadline stay editable after publishing; the options don't —
   * rewriting them would silently reassign answers people already gave.
   */
  async update(id: string, input: UpdatePollInput, currentUserId: string): Promise<PollDto> {
    const poll = await this.loadPoll(id);

    if (input.options !== undefined && poll.status !== 'DRAFT') {
      throw new ConflictException('Options can only be changed while the poll is a draft');
    }
    if (input.allowMultiple !== undefined && poll.status !== 'DRAFT') {
      throw new ConflictException('Answer mode can only be changed while the poll is a draft');
    }
    if (input.kind !== undefined && input.kind !== poll.kind && poll.status !== 'DRAFT') {
      throw new ConflictException('Poll type can only be changed while the poll is a draft');
    }

    const nextKind = input.kind ?? poll.kind;
    const isCalendar = nextKind === 'LEAVE_CALENDAR';
    const nextStartsOn =
      input.calendarStartsOn ??
      (poll.calendarStartsOn ? workDateToDayKey(poll.calendarStartsOn) : null);
    const nextEndsOn =
      input.calendarEndsOn ?? (poll.calendarEndsOn ? workDateToDayKey(poll.calendarEndsOn) : null);
    if (isCalendar && (!nextStartsOn || !nextEndsOn)) {
      throw new BadRequestException('A leave calendar poll needs a start and an end day');
    }
    if (isCalendar && nextStartsOn && nextEndsOn && nextEndsOn < nextStartsOn) {
      throw new BadRequestException('Calendar end must be on or after its start');
    }
    // Shrinking the window would strand days people already asked for outside it.
    if (
      isCalendar &&
      poll.status !== 'DRAFT' &&
      poll.leaveRequests.length > 0 &&
      nextStartsOn &&
      nextEndsOn
    ) {
      // Rejected days hold nothing, so they don't pin the window.
      const outside = poll.leaveRequests.some(
        (request) =>
          request.status !== 'RESPINS' &&
          (workDateToDayKey(request.startDate) < nextStartsOn ||
            workDateToDayKey(request.endDate) > nextEndsOn),
      );
      if (outside) {
        throw new ConflictException('The calendar cannot leave out days people already asked for');
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.poll.update({
        where: { id },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined
            ? { description: normalizeDescription(input.description) }
            : {}),
          ...(input.kind !== undefined ? { kind: input.kind } : {}),
          ...(input.allowMultiple !== undefined && !isCalendar
            ? { allowMultiple: input.allowMultiple }
            : {}),
          ...(isCalendar
            ? calendarWindowData(input)
            : { calendarStartsOn: null, calendarEndsOn: null }),
          ...(input.showLeaveBalance !== undefined
            ? { showLeaveBalance: input.showLeaveBalance }
            : {}),
          ...(input.showPublicHolidays !== undefined
            ? { showPublicHolidays: input.showPublicHolidays }
            : {}),
          ...(input.closesOn !== undefined
            ? { closesAt: input.closesOn ? endOfDay(input.closesOn) : null }
            : {}),
        },
      });

      if (isCalendar && poll.options.length > 0) {
        await tx.pollOption.deleteMany({ where: { pollId: id } });
      } else if (!isCalendar && input.options !== undefined) {
        await tx.pollOption.deleteMany({ where: { pollId: id } });
        await tx.pollOption.createMany({
          data: input.options.map((label, position) => ({ pollId: id, label, position })),
        });
      }
    });

    return this.findOne(id, currentUserId, true);
  }

  /** Opens the poll and tells every active employee it is waiting for them. */
  async publish(
    id: string,
    currentUserId: string,
  ): Promise<{ poll: PollDto; notifiedCount: number }> {
    const poll = await this.loadPoll(id);

    if (poll.status === 'OPEN') {
      throw new ConflictException('This poll is already published');
    }
    if (poll.status === 'CLOSED') {
      throw new ConflictException('This poll is closed');
    }
    if (poll.kind === 'CHOICE' && poll.options.length < 2) {
      throw new BadRequestException('A poll needs at least two options before publishing');
    }
    if (poll.kind === 'LEAVE_CALENDAR' && (!poll.calendarStartsOn || !poll.calendarEndsOn)) {
      throw new BadRequestException('A leave calendar poll needs a start and an end day');
    }

    await this.prisma.poll.update({
      where: { id },
      data: { status: 'OPEN', publishedAt: new Date() },
    });

    const recipients = await this.prisma.user.findMany({
      where: pollAudienceWhere(),
      select: { id: true },
    });

    const notifiedCount = await this.notifications.createForUsers({
      userIds: recipients.map((recipient) => recipient.id),
      kind: 'POLL',
      source: 'ADMIN',
      title: poll.kind === 'LEAVE_CALENDAR' ? 'Alege zilele de concediu' : 'Sondaj nou',
      body: poll.title,
      createdByUserId: currentUserId,
      pollId: poll.id,
    });

    return {
      poll: await this.findOne(id, currentUserId, true),
      notifiedCount,
    };
  }

  async close(id: string, currentUserId: string): Promise<PollDto> {
    const poll = await this.loadPoll(id);

    // Closing something already closed is the state the caller asked for — say
    // yes instead of failing a second click or a stale screen.
    if (poll.status === 'CLOSED') {
      return this.findOne(id, currentUserId, true);
    }

    if (poll.status !== 'OPEN') {
      throw new ConflictException('A draft poll cannot be closed');
    }

    await this.prisma.poll.update({ where: { id }, data: { status: 'CLOSED' } });
    await this.dismissPollNotifications(id);

    return this.findOne(id, currentUserId, true);
  }

  /**
   * Puts a closed poll back on the board. A deadline that has already passed is
   * dropped — otherwise the poll would reopen and refuse answers on the spot.
   * Nobody is notified again; the home banner brings it back on its own.
   */
  async reopen(id: string, currentUserId: string): Promise<PollDto> {
    const poll = await this.loadPoll(id);

    if (poll.status !== 'CLOSED') {
      throw new ConflictException('Only a closed poll can be reopened');
    }

    const deadlineHasPassed = poll.closesAt !== null && poll.closesAt.getTime() < Date.now();
    await this.prisma.poll.update({
      where: { id },
      data: { status: 'OPEN', ...(deadlineHasPassed ? { closesAt: null } : {}) },
    });

    return this.findOne(id, currentUserId, true);
  }

  async softDelete(id: string): Promise<void> {
    const poll = await this.loadPoll(id);
    await this.prisma.poll.update({ where: { id: poll.id }, data: { deletedAt: new Date() } });
    await this.dismissPollNotifications(id);
  }

  /** Records the answer. Voting again while the poll is open replaces the old one. */
  async vote(id: string, input: VotePollInput, userId: string): Promise<PollDto> {
    const poll = await this.loadPoll(id);

    this.assertAcceptsAnswers(poll);
    if (poll.kind !== 'CHOICE') {
      throw new BadRequestException('This poll is answered on its calendar');
    }

    const optionIds = [...new Set(input.optionIds)];
    if (!poll.allowMultiple && optionIds.length > 1) {
      throw new BadRequestException('This poll accepts a single answer');
    }

    const validIds = new Set(poll.options.map((option) => option.id));
    if (optionIds.some((optionId) => !validIds.has(optionId))) {
      throw new BadRequestException('Unknown option for this poll');
    }

    await this.prisma.$transaction([
      this.prisma.pollVote.deleteMany({ where: { pollId: id, userId } }),
      this.prisma.pollVote.createMany({
        data: optionIds.map((optionId) => ({ pollId: id, optionId, userId })),
      }),
    ]);

    await this.dismissNotificationFor(id, userId);

    return this.findOne(id, userId, false);
  }

  /** Throws unless the poll is open and its deadline hasn't passed. */
  assertAcceptsAnswers(poll: { status: string; closesAt: Date | null }): void {
    if (poll.status !== 'OPEN') {
      throw new ConflictException('This poll is not open for answers');
    }
    if (poll.closesAt && poll.closesAt.getTime() < Date.now()) {
      throw new ConflictException('This poll is closed');
    }
  }

  /** Marks the poll's notification read once the user has answered it. */
  async dismissNotificationFor(pollId: string, userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { pollId, userId, dismissedAt: null },
      data: { dismissedAt: new Date() },
    });
  }

  async loadPoll(id: string): Promise<PollWithRelations> {
    const poll = await this.prisma.poll.findFirst({
      where: { id, ...notDeleted() },
      include: pollInclude,
    });
    if (!poll) {
      throw new NotFoundException(`Poll with id ${id} not found`);
    }
    return poll;
  }

  private loadAudience(): Promise<{ personId: string; name: string }[]> {
    return this.prisma.user
      .findMany({
        where: pollAudienceWhere(),
        select: { personId: true, person: { select: { firstName: true, lastName: true } } },
      })
      .then((users) =>
        users.map((user) => ({ personId: user.personId, name: formatPersonName(user.person) })),
      );
  }

  private async viewerFor(userId: string, isAdmin: boolean): Promise<PollViewer> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { personId: true },
    });
    return { userId, personId: user?.personId ?? null, isAdmin };
  }

  /** A closed or deleted poll shouldn't keep nagging from the notification list. */
  private async dismissPollNotifications(pollId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { pollId, dismissedAt: null },
      data: { dismissedAt: new Date() },
    });
  }

  private toDto(
    poll: PollWithRelations,
    viewer: PollViewer,
    audience: { personId: string; name: string }[],
  ): PollDto {
    const currentUserId = viewer.userId;
    const includeVoters = viewer.isAdmin;
    const audienceCount = audience.length;
    const options: PollOptionDto[] = poll.options.map((option) => ({
      id: option.id,
      label: option.label,
      position: option.position,
      voteCount: option.votes.length,
      ...(includeVoters ? { voters: option.votes.map(toVoterDto) } : {}),
    }));

    const answeredUserIds = new Set<string>();
    const myOptionIds: string[] = [];
    for (const option of poll.options) {
      for (const vote of option.votes) {
        answeredUserIds.add(vote.userId);
        if (vote.userId === currentUserId) {
          myOptionIds.push(option.id);
        }
      }
    }

    const isCalendar = poll.kind === 'LEAVE_CALENDAR';
    const leaveAnswers = new Map<string, PollLeaveAnswerDto>();
    for (const request of poll.leaveRequests) {
      const answer = leaveAnswers.get(request.personId) ?? {
        personId: request.personId,
        name: formatPersonName(request.person),
        requests: [],
      };
      answer.requests.push({
        id: request.id,
        startDate: workDateToDayKey(request.startDate),
        endDate: workDateToDayKey(request.endDate),
        dayCount: countInclusiveLeaveDays(request.startDate, request.endDate),
        status: request.status,
      });
      leaveAnswers.set(request.personId, answer);
    }

    const hasAnswered = isCalendar
      ? viewer.personId !== null && leaveAnswers.has(viewer.personId)
      : myOptionIds.length > 0;

    const createdByPerson = poll.createdBy?.person;

    return {
      id: poll.id,
      title: poll.title,
      description: poll.description,
      allowMultiple: poll.allowMultiple,
      status: poll.status,
      closesOn: poll.closesAt ? workDateToDayKey(poll.closesAt) : null,
      publishedAt: poll.publishedAt ? poll.publishedAt.toISOString() : null,
      createdAt: poll.createdAt.toISOString(),
      createdByName: createdByPerson ? formatPersonName(createdByPerson) : null,
      options,
      answerCount: isCalendar ? leaveAnswers.size : answeredUserIds.size,
      audienceCount,
      myOptionIds,
      hasAnswered,
      kind: poll.kind,
      calendarStartsOn: poll.calendarStartsOn ? workDateToDayKey(poll.calendarStartsOn) : null,
      calendarEndsOn: poll.calendarEndsOn ? workDateToDayKey(poll.calendarEndsOn) : null,
      showLeaveBalance: poll.showLeaveBalance,
      showPublicHolidays: poll.showPublicHolidays,
      ...(isCalendar && viewer.isAdmin
        ? {
            leaveAnswers: [...leaveAnswers.values()].sort((a, b) =>
              a.name.localeCompare(b.name, 'ro'),
            ),
            notAnsweredNames: audience
              .filter((member) => !leaveAnswers.has(member.personId))
              .map((member) => member.name)
              .sort((a, b) => a.localeCompare(b, 'ro')),
          }
        : {}),
    };
  }
}
