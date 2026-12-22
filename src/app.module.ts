import { Module } from '@nestjs/common';
import { DbModule } from './db/db.module.js';
import { QueueModule } from './queue/queue.module.js';
import { StatusController } from './status.controller.js';

@Module({
  imports: [DbModule, QueueModule],
  controllers: [StatusController],
})
export class AppModule {}
