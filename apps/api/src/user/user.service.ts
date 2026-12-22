import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import type {
  CreateUserInput,
  UpdateUserInput,
  UserDto,
  UserListSortBy,
} from '@fabxpert/shared/dto/user.dto';
import type { SortOrder } from '@fabxpert/shared/dto/project.dto';
import type { PaginatedResponse } from '@fabxpert/shared/dto/pagination.dto';
import { PaginationParams } from '../common/pagination/parse-pagination.util';
import { notDeleted } from '../common/prisma/soft-delete.util';
import { AuthUserCache } from '../auth/auth-user-cache.service';
import { SessionRevocationService } from '../auth/session-revocation.service';
import { revokeUserGrants } from '../mcp/oauth/revoke-user-grants.util';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAvailabilityEventsService } from '../project/project-availability-events.service';

const BCRYPT_ROUNDS = 12;

const userSelect = {
  id: true,
  email: true,
  role: true,
  isActive: true,
  restrictedProjects: true,
  isOfficeUser: true,
  angajatExtern: true,
  personId: true,
  createdAt: true,
  updatedAt: true,
  person: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      autoPresence: true,
      dailyWorkMinutes: true,
      employeeRole: {
        select: { name: true },
      },
    },
  },
} satisfies Prisma.UserSelect;

type UserWithPerson = Prisma.UserGetPayload<{ select: typeof userSelect }>;

function toUserDto(user: UserWithPerson): UserDto {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    restrictedProjects: user.restrictedProjects,
    isOfficeUser: user.isOfficeUser,
    angajatExtern: user.angajatExtern,
    personId: user.personId,
    person: {
      id: user.person.id,
      firstName: user.person.firstName,
      lastName: user.person.lastName,
      employeeRole: user.person.employeeRole,
      autoPresence: user.person.autoPresence,
      dailyWorkMinutes: user.person.dailyWorkMinutes,
    },
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

function buildUserOrderBy(
  sortBy?: UserListSortBy,
  sortOrder: SortOrder = 'asc',
): Prisma.UserOrderByWithRelationInput[] {
  switch (sortBy) {
    case 'name':
      return [
        { person: { lastName: sortOrder } },
        { person: { firstName: sortOrder } },
        { id: 'asc' },
      ];
    default:
      return [{ email: 'asc' }, { id: 'asc' }];
  }
}

function buildUserSearchWhere(search: string): Prisma.UserWhereInput {
  const trimmed = search.trim();
  if (!trimmed) {
    return {};
  }

  const tokens = trimmed.split(/\s+/).filter((token) => token.length > 0);

  return {
    OR: [
      { email: { contains: trimmed, mode: 'insensitive' } },
      {
        person: {
          AND: tokens.map((token) => ({
            OR: [
              { firstName: { contains: token, mode: 'insensitive' } },
              { lastName: { contains: token, mode: 'insensitive' } },
            ],
          })),
        },
      },
    ],
  };
}

@Injectable()
export class UserService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availabilityEvents: ProjectAvailabilityEventsService,
    private readonly authUserCache: AuthUserCache,
    private readonly sessionRevocation: SessionRevocationService,
  ) {}

  async findAll(
    pagination: PaginationParams,
    sortBy?: UserListSortBy,
    sortOrder: SortOrder = 'asc',
    search?: string,
  ): Promise<PaginatedResponse<UserDto>> {
    const { page, pageSize } = pagination;
    const where: Prisma.UserWhereInput = {
      ...notDeleted(),
      ...buildUserSearchWhere(search ?? ''),
    };

    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        relationLoadStrategy: 'join',
        select: userSelect,
        orderBy: buildUserOrderBy(sortBy, sortOrder),
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return {
      data: rows.map(toUserDto),
      meta: { page, pageSize, total, totalPages },
    };
  }

  async findOne(id: string): Promise<UserDto> {
    const user = await this.prisma.user.findFirst({
      where: { id, ...notDeleted() },
      select: userSelect,
    });
    if (!user) {
      throw new NotFoundException(`User with id ${id} not found`);
    }
    return toUserDto(user);
  }

  async create(input: CreateUserInput): Promise<UserDto> {
    await this.assertPersonExists(input.personId);

    const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
    const fields = {
      email: input.email,
      passwordHash,
      role: input.role,
      isActive: input.isActive ?? true,
      // External collaborators only ever see the projects assigned to them.
      restrictedProjects: input.angajatExtern ? true : (input.restrictedProjects ?? false),
      // Admins are office accounts by definition; the flag is free for the rest.
      isOfficeUser: input.role === 'ADMIN' ? true : (input.isOfficeUser ?? false),
      angajatExtern: input.angajatExtern ?? false,
    };

    try {
      const user = await this.prisma.$transaction(async (tx) => {
        await freeEmailOfDeletedAccounts(tx, input.email, input.personId);

        // A person keeps one account row: one deleted earlier comes back with
        // what was typed now, and its votes and notifications come with it.
        const deleted = await tx.user.findFirst({
          where: { personId: input.personId, deletedAt: { not: null } },
          select: { id: true },
        });
        // Tokens issued before the deletion must not count again on the same id.
        return deleted
          ? tx.user.update({
              where: { id: deleted.id },
              data: { ...fields, deletedAt: null, sessionsValidFrom: new Date() },
              select: userSelect,
            })
          : tx.user.create({
              data: { ...fields, personId: input.personId },
              select: userSelect,
            });
      });
      this.authUserCache.invalidate(user.id);
      if (user.restrictedProjects) {
        this.availabilityEvents.emitChanged();
      }
      return toUserDto(user);
    } catch (error) {
      this.handleUniqueViolation(error);
    }
  }

  async update(id: string, input: UpdateUserInput, actorId: string): Promise<UserDto> {
    const existing = await this.findOne(id);
    this.assertSelfProtectionOnUpdate(id, actorId, input);

    if (input.personId !== undefined) {
      await this.assertPersonExists(input.personId);
    }

    // External collaborators only ever see the projects assigned to them, so
    // the flag is forced on for them and free for everyone else.
    const restrictedProjects =
      (input.angajatExtern ?? existing.angajatExtern) ? true : input.restrictedProjects;
    const restrictedProjectsChanged =
      restrictedProjects !== undefined && restrictedProjects !== existing.restrictedProjects;

    const data: Prisma.UserUpdateInput = {};

    if (input.email !== undefined) {
      data.email = input.email;
    }
    if (input.role !== undefined) {
      data.role = input.role;
    }
    if (input.isActive !== undefined) {
      data.isActive = input.isActive;
    }
    if (restrictedProjects !== undefined) {
      data.restrictedProjects = restrictedProjects;
    }
    if (input.isOfficeUser !== undefined) {
      data.isOfficeUser = input.isOfficeUser;
    }
    if (input.angajatExtern !== undefined) {
      data.angajatExtern = input.angajatExtern;
    }
    // Admins are office accounts by definition — including after a role change.
    if ((input.role ?? existing.role) === 'ADMIN') {
      data.isOfficeUser = true;
    }
    if (input.personId !== undefined) {
      data.person = { connect: { id: input.personId } };
    }
    if (input.password !== undefined) {
      data.passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
    }

    try {
      if (input.email !== undefined && input.email !== existing.email) {
        await freeEmailOfDeletedAccounts(this.prisma, input.email, null);
      }
      const user = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.user.update({
          where: { id },
          data,
          select: userSelect,
        });
        // Only an active admin may read through Claude. In the same
        // transaction, so the account never changes without its connections.
        if (existing.role === 'ADMIN' && !(updated.isActive && updated.role === 'ADMIN')) {
          await revokeUserGrants(tx, id);
        }
        return updated;
      });
      // Role or isActive may have changed — the guard must not trust its copy.
      this.authUserCache.invalidate(id);
      // A deactivated account is logged out now, not on its next request.
      if (existing.isActive && !user.isActive) {
        this.sessionRevocation.revoke(id);
      }
      if (restrictedProjectsChanged) {
        this.availabilityEvents.emitChanged();
      }
      return toUserDto(user);
    } catch (error) {
      this.handleUniqueViolation(error);
    }
  }

  async softDelete(id: string, actorId: string): Promise<void> {
    await this.findOne(id);

    if (id === actorId) {
      throw new BadRequestException('You cannot delete your own account');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await revokeUserGrants(tx, id);
    });
    this.authUserCache.invalidate(id);
    // A deleted account is logged out now, not on its next request.
    this.sessionRevocation.revoke(id);
  }

  private assertSelfProtectionOnUpdate(
    targetId: string,
    actorId: string,
    input: UpdateUserInput,
  ): void {
    if (targetId !== actorId) {
      return;
    }

    if (input.isActive === false) {
      throw new BadRequestException('You cannot deactivate your own account');
    }

    if (input.role === 'EMPLOYEE') {
      throw new BadRequestException('You cannot demote your own account');
    }
  }

  private async assertPersonExists(personId: string): Promise<void> {
    const person = await this.prisma.person.findFirst({
      where: { id: personId, ...notDeleted() },
    });
    if (!person) {
      throw new BadRequestException('personId does not reference an existing person');
    }
  }

  private handleUniqueViolation(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const target = error.meta?.target;
      const fields = Array.isArray(target) ? target : [];

      if (fields.includes('email')) {
        throw new ConflictException('A user with this email already exists');
      }
      if (fields.includes('personId')) {
        throw new ConflictException('This person already has a user account');
      }
    }

    throw error;
  }
}

/**
 * A deleted account gives up its e-mail to whoever uses it next. The address is
 * kept, made unique by the account id, so it stays readable in the database.
 * The person's own deleted account is left alone: create revives it instead.
 */
async function freeEmailOfDeletedAccounts(
  db: Prisma.TransactionClient,
  email: string,
  keepForPersonId: string | null,
): Promise<void> {
  const holders = await db.user.findMany({
    where: {
      email,
      deletedAt: { not: null },
      ...(keepForPersonId ? { personId: { not: keepForPersonId } } : {}),
    },
    select: { id: true },
  });
  for (const holder of holders) {
    await db.user.update({
      where: { id: holder.id },
      data: { email: `${email}#deleted-${holder.id}` },
    });
  }
}
