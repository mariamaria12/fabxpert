import { Module } from '@nestjs/common';
import { LeaveModule } from '../leave/leave.module';
import { NotificationModule } from '../notification/notification.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PollController } from './poll.controller';
import { PollLeaveCalendarService } from './poll-leave-calendar.service';
import { PollService } from './poll.service';

@Module({
  imports: [PrismaModule, NotificationModule, LeaveModule],
  controllers: [PollController],
  providers: [PollService, PollLeaveCalendarService],
})
export class PollModule {}
