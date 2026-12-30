import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { HoursCategory, Prisma } from '@prisma/client';
import type {
  CreateHoursCategoryInput,
  HoursCategoryDto,
  UpdateHoursCategoryInput,
} from '@fabxpert/shared/dto/hours-category.dto';
import { moveDeletedNameAside } from '../common/prisma/move-deleted-name-aside.util';
import { notDeleted } from '../common/prisma/soft-delete.util';
import { createOrReviveSoftDeletedByName } from '../common/prisma/lookup-revive-create.util';
import { PrismaService } from '../prisma/prisma.service';

function toHoursCategoryDto(category: HoursCategory): HoursCategoryDto {
  return {
    id: category.id,
    name: category.name,
    isActive: category.isActive,
    fillsDailyNorm: category.fillsDailyNorm,
    sortOrder: category.sortOrder,
    createdAt: category.createdAt.toISOString(),
    updatedAt: category.updatedAt.toISOString(),
  };
}

@Injectable()
export class HoursCategoryService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(includeInactive: boolean): Promise<HoursCategoryDto[]> {
    const rows = await this.prisma.hoursCategory.findMany({
      where: { ...notDeleted(), ...(includeInactive ? {} : { isActive: true }) },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toHoursCategoryDto);
  }

  async findOne(id: string): Promise<HoursCategoryDto> {
    const category = await this.prisma.hoursCategory.findFirst({
      where: { id, ...notDeleted() },
    });
    if (!category) {
      throw new NotFoundException(`Hours category with id ${id} not found`);
    }
    return toHoursCategoryDto(category);
  }

  /** A new category goes to the end of the list, so it fills the norm last. */
  async create(input: CreateHoursCategoryInput): Promise<HoursCategoryDto> {
    const last = await this.prisma.hoursCategory.aggregate({
      where: notDeleted(),
      _max: { sortOrder: true },
    });
    const sortOrder = (last._max.sortOrder ?? 0) + 1;

    const category = await createOrReviveSoftDeletedByName(input.name, {
      findByName: (name) => this.prisma.hoursCategory.findFirst({ where: { name } }),
      conflictMessage: 'An hours category with this name already exists',
      revive: (existing) =>
        this.prisma.hoursCategory.update({
          where: { id: existing.id },
          data: {
            deletedAt: null,
            isActive: input.isActive ?? true,
            // Recreated as the form says, not as the deleted row was.
            fillsDailyNorm: input.fillsDailyNorm ?? false,
            sortOrder,
          },
        }),
      create: () => this.prisma.hoursCategory.create({ data: { ...input, sortOrder } }),
      onUniqueViolation: (error) => this.handleUniqueViolation(error),
    });

    return toHoursCategoryDto(category);
  }

  async update(id: string, input: UpdateHoursCategoryInput): Promise<HoursCategoryDto> {
    const existing = await this.findOne(id);

    try {
      const category = await this.prisma.$transaction(async (tx) => {
        // A rename onto the name of a deleted category wins; the deleted one steps aside.
        if (input.name !== undefined && input.name !== existing.name) {
          await moveDeletedNameAside({
            name: input.name,
            label: 'ștearsă',
            findDeletedHolder: (name) =>
              tx.hoursCategory.findFirst({
                where: { name, deletedAt: { not: null } },
                select: { id: true },
              }),
            isNameTaken: async (name) => (await tx.hoursCategory.count({ where: { name } })) > 0,
            rename: (holderId, name) =>
              tx.hoursCategory.update({ where: { id: holderId }, data: { name } }),
          });
        }
        return tx.hoursCategory.update({ where: { id }, data: input });
      });
      return toHoursCategoryDto(category);
    } catch (error) {
      this.handleUniqueViolation(error);
    }
  }

  /** Saves the order of the whole list: the list has to name every category once. */
  async reorder(ids: string[]): Promise<HoursCategoryDto[]> {
    const existing = await this.prisma.hoursCategory.findMany({
      where: notDeleted(),
      select: { id: true },
    });
    const known = new Set(existing.map((category) => category.id));
    const named = new Set(ids);
    if (named.size !== ids.length || named.size !== known.size || ids.some((id) => !known.has(id))) {
      throw new BadRequestException('The order has to list every hours category exactly once');
    }

    await this.prisma.$transaction(
      ids.map((id, index) =>
        this.prisma.hoursCategory.update({ where: { id }, data: { sortOrder: index + 1 } }),
      ),
    );
    return this.findAll(true);
  }

  /**
   * A category still set on an activity cannot go: its hours would keep being
   * counted under a row nobody can see or change.
   */
  async softDelete(id: string): Promise<void> {
    await this.findOne(id);
    const inUse = await this.prisma.activity.findMany({
      where: { hoursCategoryId: id, ...notDeleted() },
      select: { name: true },
      orderBy: { name: 'asc' },
    });
    if (inUse.length > 0) {
      throw new ConflictException(
        `Categoria e folosită la: ${inUse.map((activity) => activity.name).join(', ')}. Schimbă întâi categoria acestor activități.`,
      );
    }
    await this.prisma.hoursCategory.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  private handleUniqueViolation(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const target = error.meta?.target;
      const fields = Array.isArray(target) ? target : [];

      if (fields.includes('name')) {
        throw new ConflictException('An hours category with this name already exists');
      }
    }

    throw error;
  }
}
