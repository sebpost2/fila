import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Sse,
  UseGuards,
  type MessageEvent,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { interval, map, merge, type Observable } from 'rxjs';
import { z } from 'zod';
import { BoardEvents } from './board-events.service.js';
import { QueueService } from './queue.service.js';
import { StaffGuard } from './staff.guard.js';

const takeTicket = z.object({ serviceId: z.number().int().positive() });
const finishTicket = z.object({ outcome: z.enum(['served', 'no_show']) });
const counterId = z.coerce.number().int().positive();

@Controller()
export class QueueController {
  constructor(
    private readonly queue: QueueService,
    private readonly events: BoardEvents,
  ) {}

  @Get('board')
  board() {
    return this.queue.board();
  }

  /** Server-Sent Events: the board now, and again after every change. */
  @SkipThrottle()
  @Sse('board/stream')
  stream(): Observable<MessageEvent> {
    return merge(
      this.events.board$.pipe(map((board): MessageEvent => ({ data: board }))),
      // Proxies drop a silent connection; a comment line every 25 s keeps it open.
      interval(25_000).pipe(
        map((): MessageEvent => ({ comment: 'keep-alive' })),
      ),
    );
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('tickets')
  take(@Body({ schema: takeTicket }) body: z.infer<typeof takeTicket>) {
    return this.queue.take(body.serviceId);
  }

  @Get('tickets/:id')
  ticket(@Param('id', { schema: z.uuid() }) id: string) {
    return this.queue.ticket(id);
  }

  @UseGuards(StaffGuard)
  @HttpCode(200)
  @Post('counters/:id/next')
  async next(@Param('id', { schema: counterId }) id: number) {
    return { ticket: await this.queue.callNext(id) };
  }

  @UseGuards(StaffGuard)
  @HttpCode(200)
  @Post('counters/:id/finish')
  finish(
    @Param('id', { schema: counterId }) id: number,
    @Body({ schema: finishTicket }) body: z.infer<typeof finishTicket>,
  ) {
    return this.queue.finish(id, body.outcome);
  }
}
