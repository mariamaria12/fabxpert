import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { HoursCategoryController } from './hours-category.controller';
import { HoursCategoryService } from './hours-category.service';

@Module({
  imports: [PrismaModule],
  controllers: [HoursCategoryController],
  providers: [HoursCategoryService],
})
export class HoursCategoryModule {}
