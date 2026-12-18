import { z } from 'zod';
import { LEAVE_CALENDAR_MAX_DAYS } from '../leaveCalendar';
import { isCalendarDateString } from '../workDate';
import type { LeaveStatus } from './leave.dto';

export const POLL_STATUS_VALUES = ['DRAFT', 'OPEN', 'CLOSED'] as const;
export type PollStatus = (typeof POLL_STATUS_VALUES)[number];

export const POLL_KIND_VALUES = ['CHOICE', 'LEAVE_CALENDAR'] as const;
export type PollKind = (typeof POLL_KIND_VALUES)[number];

export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 10;
export const POLL_TITLE_MAX_LENGTH = 160;
export const POLL_DESCRIPTION_MAX_LENGTH = 500;
export const POLL_OPTION_MAX_LENGTH = 120;

const pollDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .refine(isCalendarDateString, 'Date does not exist');

const pollOptionsSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1, 'Option text is required')
      .max(
        POLL_OPTION_MAX_LENGTH,
        `Option text cannot exceed ${POLL_OPTION_MAX_LENGTH} characters`,
      ),
  )
  .min(POLL_MIN_OPTIONS, `A poll needs at least ${POLL_MIN_OPTIONS} options`)
  .max(POLL_MAX_OPTIONS, `A poll cannot have more than ${POLL_MAX_OPTIONS} options`)
  .refine(
    (options) => new Set(options.map((option) => option.toLowerCase())).size === options.length,
    { message: 'Options must be distinct' },
  );

const pollFieldsSchema = z.object({
  kind: z.enum(POLL_KIND_VALUES).optional(),
  title: z
    .string()
    .trim()
    .min(1, 'Title is required')
    .max(POLL_TITLE_MAX_LENGTH, `Title cannot exceed ${POLL_TITLE_MAX_LENGTH} characters`),
  description: z
    .string()
    .trim()
    .max(
      POLL_DESCRIPTION_MAX_LENGTH,
      `Description cannot exceed ${POLL_DESCRIPTION_MAX_LENGTH} characters`,
    )
    .optional(),
  /** CHOICE only. */
  options: pollOptionsSchema.optional(),
  allowMultiple: z.boolean().optional(),
  /** Last day answers are accepted, inclusive. Omit to keep it open until closed by hand. */
  closesOn: pollDateSchema.nullish(),
  /** LEAVE_CALENDAR only: the days employees can pick from, both inclusive. */
  calendarStartsOn: pollDateSchema.optional(),
  calendarEndsOn: pollDateSchema.optional(),
  showLeaveBalance: z.boolean().optional(),
  showPublicHolidays: z.boolean().optional(),
});

function dayDistance(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

type PollFields = z.infer<typeof pollFieldsSchema>;

function checkCalendarWindow(value: Partial<PollFields>, context: z.RefinementCtx) {
  if (!value.calendarStartsOn || !value.calendarEndsOn) {
    return;
  }
  const span = dayDistance(value.calendarStartsOn, value.calendarEndsOn);
  if (span < 0) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['calendarEndsOn'],
      message: 'Calendar end must be on or after its start',
    });
  } else if (span >= LEAVE_CALENDAR_MAX_DAYS) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['calendarEndsOn'],
      message: `Calendar cannot span more than ${LEAVE_CALENDAR_MAX_DAYS} days`,
    });
  }
}

export const createPollSchema = pollFieldsSchema.superRefine((value, context) => {
  if ((value.kind ?? 'CHOICE') === 'CHOICE') {
    if (!value.options) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['options'],
        message: `A poll needs at least ${POLL_MIN_OPTIONS} options`,
      });
    }
    return;
  }

  if (!value.calendarStartsOn) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['calendarStartsOn'],
      message: 'Calendar start is required',
    });
  }
  if (!value.calendarEndsOn) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['calendarEndsOn'],
      message: 'Calendar end is required',
    });
  }
  checkCalendarWindow(value, context);
});

/** Kind and options can only be rewritten while the poll is still a draft — see the API. */
export const updatePollSchema = pollFieldsSchema.partial().superRefine(checkCalendarWindow);

export const votePollSchema = z.object({
  optionIds: z.array(z.string().trim().min(1)).min(1, 'Pick at least one option'),
});

export type CreatePollInput = z.infer<typeof createPollSchema>;
export type UpdatePollInput = z.infer<typeof updatePollSchema>;
export type VotePollInput = z.infer<typeof votePollSchema>;

/** The answer to a leave calendar poll: every day the user wants off. Empty withdraws it. */
export const answerLeaveCalendarSchema = z.object({
  days: z.array(pollDateSchema).max(LEAVE_CALENDAR_MAX_DAYS),
});

export type AnswerLeaveCalendarInput = z.infer<typeof answerLeaveCalendarSchema>;

export const leaveCalendarPreviewQuerySchema = z.object({
  personId: z.string().trim().min(1),
  from: pollDateSchema,
  to: pollDateSchema,
  /** A saved poll being previewed: its answers then read as answers, not other leave. */
  pollId: z.string().trim().min(1).optional(),
});

/** Someone who picked an option. Only sent to admins. */
export interface PollVoterDto {
  userId: string;
  name: string;
}

export interface PollOptionDto {
  id: string;
  label: string;
  position: number;
  voteCount: number;
  /** Who picked it — admin only; employees just get `voteCount`. */
  voters?: PollVoterDto[];
}

/** One leave request someone made through a leave calendar poll. Admin only. */
export interface PollLeaveRequestDto {
  id: string;
  startDate: string;
  endDate: string;
  dayCount: number;
  status: LeaveStatus;
}

export interface PollLeaveAnswerDto {
  personId: string;
  name: string;
  requests: PollLeaveRequestDto[];
}

export interface PollDto {
  id: string;
  kind: PollKind;
  title: string;
  description: string | null;
  allowMultiple: boolean;
  status: PollStatus;
  /** Last day answers are accepted (`YYYY-MM-DD`), or null when open-ended. */
  closesOn: string | null;
  publishedAt: string | null;
  createdAt: string;
  createdByName: string | null;
  options: PollOptionDto[];
  /** People who answered. */
  answerCount: number;
  /** People the poll was published to; 0 while it is still a draft. */
  audienceCount: number;
  /** Options the current user picked — empty when they haven't answered yet. */
  myOptionIds: string[];
  /** Whether the current user has answered, whatever the kind. */
  hasAnswered: boolean;
  /** LEAVE_CALENDAR only (null otherwise): the days on offer, both inclusive. */
  calendarStartsOn: string | null;
  calendarEndsOn: string | null;
  showLeaveBalance: boolean;
  showPublicHolidays: boolean;
  /** LEAVE_CALENDAR, admin only: who asked for which days. */
  leaveAnswers?: PollLeaveAnswerDto[];
  /** LEAVE_CALENDAR, admin only: who hasn't picked any day yet. */
  notAnsweredNames?: string[];
}

/** One year's annual-leave balance, as the calendar shows it. */
export interface LeaveCalendarBalanceDto {
  year: number;
  annualLeaveDays: number;
  /** Approved leave already taken out of the year. */
  usedDays: number;
  remainingDays: number;
}

/** A leave request touching the calendar window. */
export interface LeaveCalendarRequestDto {
  id: string;
  startDate: string;
  endDate: string;
  status: LeaveStatus;
  /** Made through this poll — pending ones are what an answer replaces. */
  fromThisPoll: boolean;
}

/** What one person's calendar needs: their balance and the leave already in the window. */
export interface LeaveCalendarDto {
  from: string;
  to: string;
  balances: LeaveCalendarBalanceDto[];
  requests: LeaveCalendarRequestDto[];
}

export interface AnswerLeaveCalendarResponse {
  poll: PollDto;
  calendar: LeaveCalendarDto;
}

export interface PublishPollResponse {
  poll: PollDto;
  /** Employees notified by the publish. */
  notifiedCount: number;
}
