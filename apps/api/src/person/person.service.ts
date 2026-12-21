import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  CreatePersonInput,
  PersonAccountFilter,
  PersonDto,
  PersonListSortBy,
  UpdatePersonInput,
} from '@fabxpert/shared/dto/person.dto';
import type { SortOrder } from '@fabxpert/shared/dto/project.dto';
import type { PaginatedResponse } from '@fabxpert/shared/dto/pagination.dto';
import { PaginationParams } from '../common/pagination/parse-pagination.util';
import { notDeleted } from '../common/prisma/soft-delete.util';
import { PrismaService } from '../prisma/prisma.service';

const personInclude = {
  employeeRole: {
    select: {
      id: true,
      name: true,
    },
  },
} satisfies Prisma.PersonInclude;

/** An account its owner can still sign in with. */
const ACTIVE_ACCOUNT = { deletedAt: null, isActive: true } satisfies Prisma.UserWhereInput;

type PersonWithRole = Prisma.PersonGetPayload<{ include: typeof personInclude }>;

function buildPersonOrderBy(
  sortBy?: PersonListSortBy,
  sortOrder: SortOrder = 'asc',
): Prisma.PersonOrderByWithRelationInput[] {
  const tiebreaker: Prisma.PersonOrderByWithRelationInput = { id: 'asc' };

  switch (sortBy) {
    case 'name':
      return [{ lastName: sortOrder }, { firstName: sortOrder }, tiebreaker];
    default:
      return [{ lastName: 'asc' }, { firstName: 'asc' }, tiebreaker];
  }
}

function toPersonDto(person: PersonWithRole): PersonDto {
  return {
    id: person.id,
    firstName: person.firstName,
    lastName: person.lastName,
    email: person.email,
    phone: person.phone,
    employeeRoleId: person.employeeRoleId,
    employeeRole: person.employeeRole,
    annualLeaveDays: person.annualLeaveDays,
    autoPresence: person.autoPresence,
    dailyWorkMinutes: person.dailyWorkMinutes,
    createdAt: person.createdAt.toISOString(),
    updatedAt: person.updatedAt.toISOString(),
  };
}

@Injectable()
export class PersonService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(
    pagination: PaginationParams,
    sortBy?: PersonListSortBy,
    sortOrder: SortOrder = 'asc',
    account?: PersonAccountFilter,
    excludeDeactivated = false,
  ): Promise<PaginatedResponse<PersonDto>> {
    const { page, pageSize } = pagination;
    const where: Prisma.PersonWhereInput = {
      ...notDeleted(),
      ...(account === 'active' ? { user: { is: ACTIVE_ACCOUNT } } : {}),
      // No account at all, or one that was deleted or deactivated.
      ...(account === 'none' ? { NOT: { user: { is: ACTIVE_ACCOUNT } } } : {}),
      // Same rule as "nu a pontat": no live account, or one that can sign in.
      ...(excludeDeactivated
        ? { AND: [{ NOT: { user: { is: { deletedAt: null, isActive: false } } } }] }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.person.count({ where }),
      this.prisma.person.findMany({
        where,
        relationLoadStrategy: 'join',
        include: personInclude,
        orderBy: buildPersonOrderBy(sortBy, sortOrder),
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return {
      data: rows.map(toPersonDto),
      meta: { page, pageSize, total, totalPages },
    };
  }

  async findOne(id: string): Promise<PersonDto> {
    const person = await this.prisma.person.findFirst({
      where: { id, ...notDeleted() },
      include: personInclude,
    });
    if (!person) {
      throw new NotFoundException(`Person with id ${id} not found`);
    }
    return toPersonDto(person);
  }

  async create(input: CreatePersonInput): Promise<PersonDto> {
    if (input.employeeRoleId !== undefined) {
      await this.assertEmployeeRoleExists(input.employeeRoleId);
    }

    const person = await this.prisma.person.create({
      data: input,
      include: personInclude,
    });
    return toPersonDto(person);
  }

  async update(id: string, input: UpdatePersonInput): Promise<PersonDto> {
    const current = await this.findOne(id);

    // Only a role being given has to exist. One the person already holds may have
    // been deleted since; saving the phone must not fail on it.
    if (input.employeeRoleId && input.employeeRoleId !== current.employeeRoleId) {
      await this.assertEmployeeRoleExists(input.employeeRoleId);
    }

    const person = await this.prisma.person.update({
      where: { id },
      data: input,
      include: personInclude,
    });
    return toPersonDto(person);
  }

  async softDelete(id: string): Promise<void> {
    await this.findOne(id);
    await this.prisma.person.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  private async assertEmployeeRoleExists(employeeRoleId: string): Promise<void> {
    const role = await this.prisma.employeeRole.findFirst({
      where: { id: employeeRoleId, ...notDeleted() },
    });
    if (!role) {
      throw new BadRequestException('employeeRoleId does not reference an existing employee role');
    }
  }
}
