import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Activity, Prisma } from '@prisma/client';
import type {
  ActivityDto,
  CreateActivityInput,
  UpdateActivityInput,
} from '@fabxpert/shared/dto/activity.dto';
import { moveDeletedNameAside } from '../common/prisma/move-deleted-name-aside.util';
import { notDeleted } from '../common/prisma/soft-delete.util';
import { createOrReviveSoftDeletedByName } from '../common/prisma/lookup-revive-create.util';
import { PrismaService } from '../prisma/prisma.service';

function toActivityDto(activity: Activity): ActivityDto {
  return {
    id: activity.id,
    name: activity.name,
    color: activity.color,
    isActive: activity.isActive,
    tracksAssemblies: activity.tracksAssemblies,
    showInWorkshop: activity.showInWorkshop,
    showOnSite: activity.showOnSite,
    showWithoutProject: activity.showWithoutProject,
    hoursCategoryId: activity.hoursCategoryId,
    createdAt: activity.createdAt.toISOString(),
    updatedAt: activity.updatedAt.toISOString(),
  };
}

@Injectable()
export class ActivityService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(userRole: string, includeInactive: boolean): Promise<ActivityDto[]> {
    const showInactive = userRole === 'ADMIN' && includeInactive;

    const rows = await this.prisma.activity.findMany({
      where: {
        ...notDeleted(),
        ...(showInactive ? {} : { isActive: true }),
      },
      orderBy: { name: 'asc' },
    });

    return rows.map(toActivityDto);
  }

  async findOne(id: string): Promise<ActivityDto> {
    const activity = await this.prisma.activity.findFirst({
      where: { id, ...notDeleted() },
    });
    if (!activity) {
      throw new NotFoundException(`Activity with id ${id} not found`);
    }
    return toActivityDto(activity);
  }

  async create(input: CreateActivityInput): Promise<ActivityDto> {
    await this.assertHoursCategoryExists(input.hoursCategoryId);
    const activity = await createOrReviveSoftDeletedByName(input.name, {
      findByName: (name) => this.prisma.activity.findFirst({ where: { name } }),
      conflictMessage: 'An activity with this name already exists',
      revive: (existing) =>
        this.prisma.activity.update({
          where: { id: existing.id },
          data: {
            deletedAt: null,
            isActive: input.isActive ?? true,
            ...(input.color !== undefined ? { color: input.color } : {}),
            // Recreated with the step on or off: that choice wins over the old row's.
            ...(input.tracksAssemblies !== undefined
              ? { tracksAssemblies: input.tracksAssemblies }
              : {}),
            ...(input.showInWorkshop !== undefined
              ? { showInWorkshop: input.showInWorkshop }
              : {}),
            ...(input.showOnSite !== undefined ? { showOnSite: input.showOnSite } : {}),
            ...(input.showWithoutProject !== undefined
              ? { showWithoutProject: input.showWithoutProject }
              : {}),
            ...(input.hoursCategoryId !== undefined
              ? { hoursCategoryId: input.hoursCategoryId }
              : {}),
          },
        }),
      create: () => this.prisma.activity.create({ data: input }),
      onUniqueViolation: (error) => this.handleUniqueViolation(error),
    });

    return toActivityDto(activity);
  }

  async update(id: string, input: UpdateActivityInput): Promise<ActivityDto> {
    const existing = await this.findOne(id);
    await this.assertHoursCategoryExists(input.hoursCategoryId);

    try {
      const activity = await this.prisma.$transaction(async (tx) => {
        // A rename onto the name of a deleted activity wins; the deleted one
        // steps aside, and its old hours show under the new label.
        if (input.name !== undefined && input.name !== existing.name) {
          await moveDeletedNameAside({
            name: input.name,
            label: 'ștearsă',
            findDeletedHolder: (name) =>
              tx.activity.findFirst({
                where: { name, deletedAt: { not: null } },
                select: { id: true },
              }),
            isNameTaken: async (name) => (await tx.activity.count({ where: { name } })) > 0,
            rename: (holderId, name) =>
              tx.activity.update({ where: { id: holderId }, data: { name } }),
          });
        }
        return tx.activity.update({ where: { id }, data: input });
      });
      return toActivityDto(activity);
    } catch (error) {
      this.handleUniqueViolation(error);
    }
  }

  async softDelete(id: string): Promise<void> {
    await this.findOne(id);
    await this.prisma.activity.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  /** An inactive category is still a valid one: it only leaves the admin's picker. */
  private async assertHoursCategoryExists(id: string | null | undefined): Promise<void> {
    if (id == null) {
      return;
    }
    const category = await this.prisma.hoursCategory.findFirst({
      where: { id, ...notDeleted() },
      select: { id: true },
    });
    if (!category) {
      throw new BadRequestException(`Hours category with id ${id} not found`);
    }
  }

  private handleUniqueViolation(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const target = error.meta?.target;
      const fields = Array.isArray(target) ? target : [];

      if (fields.includes('name')) {
        throw new ConflictException('An activity with this name already exists');
      }
    }

    throw error;
  }
}
