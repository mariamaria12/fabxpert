import {
  Body,
  Controller,
  Delete,
  Get,
  BadRequestException,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import {
  createLeaveRequestSchema,
  updateLeaveRequestSchema,
  reviewLeaveRequestSchema,
  LEAVE_STATUS_VALUES,
  LEAVE_TYPE_VALUES,
  type CreateLeaveRequestInput,
  type UpdateLeaveRequestInput,
  type ReviewLeaveRequestInput,
} from '@fabxpert/shared/dto/leave.dto';
import { parseWorkDateString } from '@fabxpert/shared/workDate';
import { AuthenticatedUser } from '../auth/jwt.strategy';
import { Roles } from '../auth/decorators/roles.decorator';
import { parsePagination } from '../common/pagination/parse-pagination.util';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { LeaveService, type LeaveRequestListFilters } from './leave.service';
import { parseSummaryPeriodQuery } from '../timesheet/timesheet-summary-period.util';

const idParamSchema = z.string().trim().min(1);

const uuidQuerySchema = z
  .string()
  .regex(
    /^([0-9a-f]{8}|p[0-9a-f]{7})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    'Invalid UUID format',
  );

const dayQuerySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .transform((value, context) => {
    try {
      return parseWorkDateString(value);
    } catch {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid date' });
      return z.NEVER;
    }
  });

const listFiltersSchema = z.object({
  status: z.enum(LEAVE_STATUS_VALUES).optional(),
  type: z.enum(LEAVE_TYPE_VALUES).optional(),
  personId: uuidQuerySchema.optional(),
  from: dayQuerySchema.optional(),
  to: dayQuerySchema.optional(),
});

function parseListFilters(query: Record<string, string>): LeaveRequestListFilters {
  const result = listFiltersSchema.safeParse({
    status: query.status,
    type: query.type,
    personId: query.personId,
    from: query.from,
    to: query.to,
  });
  // A filter that cannot be read is refused: dropping it would answer with
  // everyone's requests, as the timesheet list already guards against.
  if (!result.success) {
    throw new BadRequestException(result.error.issues[0]?.message ?? 'Invalid filters');
  }
  return { ...result.data };
}

@Controller('leave-requests')
export class LeaveController {
  constructor(private readonly leaveService: LeaveService) {}

  @Get('mine')
  @Roles('ADMIN', 'EMPLOYEE')
  findMine(
    @Req() req: Request & { user: AuthenticatedUser },
    @Query() query: Record<string, string>,
  ) {
    return this.leaveService.findMine(req.user, parsePagination(query));
  }

  @Get('my-balance')
  @Roles('ADMIN', 'EMPLOYEE')
  getMyBalance(@Req() req: Request & { user: AuthenticatedUser }) {
    return this.leaveService.getMyBalance(req.user);
  }

  @Get('balance/:personId')
  @Roles('ADMIN')
  getBalance(
    @Param('personId', new ZodValidationPipe(uuidQuerySchema)) personId: string,
  ) {
    return this.leaveService.getBalanceForPerson(personId);
  }

  @Get('balances')
  @Roles('ADMIN')
  listBalances(@Query('year') year?: string) {
    const parsedYear = year ? Number.parseInt(year, 10) : new Date().getFullYear();
    if (!Number.isFinite(parsedYear) || parsedYear < 2000 || parsedYear > 2100) {
      throw new BadRequestException('Invalid year');
    }
    return this.leaveService.findAllBalances(parsedYear);
  }

  @Get('on-leave')
  @Roles('ADMIN')
  findOnLeave(@Query() query: Record<string, string>) {
    const resolved = parseSummaryPeriodQuery(query);
    if (resolved.from === null || resolved.to === null) {
      throw new BadRequestException('on-leave requires a bounded period');
    }

    return this.leaveService.findOnLeave(resolved.period, resolved.from, resolved.to);
  }

  /** Sidebar badge — a count only, so it never loads request rows. */
  @Get('pending-count')
  @Roles('ADMIN')
  countPending() {
    return this.leaveService.countPending();
  }

  @Get()
  @Roles('ADMIN')
  findAll(@Query() query: Record<string, string>) {
    return this.leaveService.findAll(parsePagination(query), parseListFilters(query));
  }

  @Post()
  @Roles('ADMIN', 'EMPLOYEE')
  @HttpCode(HttpStatus.CREATED)
  create(
    @Req() req: Request & { user: AuthenticatedUser },
    @Body(new ZodValidationPipe(createLeaveRequestSchema)) input: CreateLeaveRequestInput,
  ) {
    return this.leaveService.create(req.user, input);
  }

  @Get([':id/export', ':id/export.docx'])
  @Roles('ADMIN', 'EMPLOYEE')
  async exportDocx(
    @Req() req: Request & { user: AuthenticatedUser },
    @Param('id', new ZodValidationPipe(idParamSchema)) id: string,
  ): Promise<StreamableFile> {
    const { buffer, filename } = await this.leaveService.exportDocx(req.user, id);

    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      disposition: `attachment; filename="${filename}"`,
    });
  }

  @Get(':id')
  @Roles('ADMIN')
  findOne(@Param('id', new ZodValidationPipe(idParamSchema)) id: string) {
    return this.leaveService.findOneAdmin(id);
  }

  @Patch(':id')
  @Roles('ADMIN', 'EMPLOYEE')
  update(
    @Req() req: Request & { user: AuthenticatedUser },
    @Param('id', new ZodValidationPipe(idParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateLeaveRequestSchema)) input: UpdateLeaveRequestInput,
  ) {
    return this.leaveService.update(req.user, id, input);
  }

  @Delete(':id')
  @Roles('ADMIN', 'EMPLOYEE')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Req() req: Request & { user: AuthenticatedUser },
    @Param('id', new ZodValidationPipe(idParamSchema)) id: string,
  ) {
    await this.leaveService.softDelete(req.user, id);
  }

  @Post(':id/review')
  @Roles('ADMIN')
  @HttpCode(HttpStatus.OK)
  review(
    @Req() req: Request & { user: AuthenticatedUser },
    @Param('id', new ZodValidationPipe(idParamSchema)) id: string,
    @Body(new ZodValidationPipe(reviewLeaveRequestSchema)) input: ReviewLeaveRequestInput,
  ) {
    return this.leaveService.review(req.user, id, input);
  }
}
