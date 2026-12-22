import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { DbModule } from './db/db.module.js';
import { QueueModule } from './queue/queue.module.js';
import { StatusController } from './status.controller.js';

@Module({
  imports: [
    // ponytail: counts live in this instance's memory. Move them to Redis if several instances
    // must share one budget; per instance is enough to stop a script hammering the demo.
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 120 }],
      errorMessage: 'Vas muy rápido. Espera un minuto y vuelve a intentar.',
    }),
    DbModule,
    QueueModule,
  ],
  controllers: [StatusController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
