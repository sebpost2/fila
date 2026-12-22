import { Injectable } from '@nestjs/common';
import { Client } from 'pg';
import { Observable, retry, shareReplay, switchMap } from 'rxjs';
import { databaseUrl } from '../db/db.service.js';
import { BOARD_CHANNEL, QueueService } from './queue.service.js';
import type { Board } from './types.js';

@Injectable()
export class BoardEvents {
  /**
   * The board as it is now, then again after every change, whichever server instance made it:
   * the change travels through Postgres (LISTEN/NOTIFY), not through this process's memory.
   * One LISTEN connection per instance, opened by the first subscriber and closed with the last.
   */
  readonly board$: Observable<Board>;

  constructor(queue: QueueService) {
    const changes$ = new Observable<void>((subscriber) => {
      // LISTEN needs a session of its own: a pooled (PgBouncer) connection would drop it.
      const client = new Client({
        connectionString: process.env.DATABASE_URL_UNPOOLED ?? databaseUrl(),
      });
      client.on('notification', () => subscriber.next());
      client.on('error', (err) => subscriber.error(err));
      client.on('end', () =>
        subscriber.error(new Error('LISTEN connection closed')),
      );
      client
        .connect()
        .then(() => client.query(`LISTEN ${BOARD_CHANNEL}`))
        // First emission only once listening: nothing committed from here on can be missed.
        .then(() => subscriber.next())
        .catch((err) => subscriber.error(err));
      return () => void client.end().catch(() => undefined);
    });

    this.board$ = changes$.pipe(
      switchMap(() => queue.board()),
      // A dropped connection or a failed query reconnects; streams stay open meanwhile.
      retry({ delay: 2000 }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
  }
}
