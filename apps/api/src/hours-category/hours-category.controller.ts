import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  createHoursCategorySchema,
  reorderHoursCategoriesSchema,
  updateHoursCategorySchema,
  type CreateHoursCategoryInput,
  type ReorderHoursCategoriesInput,
  type UpdateHoursCategoryInput,
} from '@fabxpert/shared/dto/hours-category.dto';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { HoursCategoryService } from './hours-category.service';

const idParamSchema = z.string().trim().min(1);

/** The admin's list of hours counted apart from ordinary work. */
@Controller('hours-categories')
@Roles('ADMIN')
export class HoursCategoryController {
  constructor(private readonly hoursCategoryService: HoursCategoryService) {}

  @Get()
  findAll(@Query() query: Record<string, string>) {
    return this.hoursCategoryService.findAll(query.includeInactive === 'true');
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @Body(new ZodValidationPipe(createHoursCategorySchema)) input: CreateHoursCategoryInput,
  ) {
    return this.hoursCategoryService.create(input);
  }

  @Put('order')
  reorder(
    @Body(new ZodValidationPipe(reorderHoursCategoriesSchema)) input: ReorderHoursCategoriesInput,
  ) {
    return this.hoursCategoryService.reorder(input.ids);
  }

  @Patch(':id')
  update(
    @Param('id', new ZodValidationPipe(idParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateHoursCategorySchema)) input: UpdateHoursCategoryInput,
  ) {
    return this.hoursCategoryService.update(id, input);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', new ZodValidationPipe(idParamSchema)) id: string) {
    await this.hoursCategoryService.softDelete(id);
  }
}
