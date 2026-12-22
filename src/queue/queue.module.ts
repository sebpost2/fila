import { Module } from '@nestjs/common';
import { BoardEvents } from './board-events.service.js';
import { QueueController } from './queue.controller.js';
import { QueueService } from './queue.service.js';
import { StaffGuard } from './staff.guard.js';

@Module({
  controllers: [QueueController],
  providers: [QueueService, BoardEvents, StaffGuard],
})
export class QueueModule {}
