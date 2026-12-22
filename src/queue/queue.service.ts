import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { DbService } from '../db/db.service.js';
import { etaMinutes, ticketCode } from './ticket.js';
import type { Board, Outcome, TicketStatus, TicketView } from './types.js';

/** Every change to the queue is announced here (Postgres NOTIFY), for the live board. */
export const BOARD_CHANNEL = 'fila_board';
/** Ceiling for a public demo: nobody fills the database by scripting the kiosk. */
export const DAILY_TICKET_LIMIT = 500;

type Db = Pool | PoolClient;

const notify = (db: Db) => db.query(`SELECT pg_notify('${BOARD_CHANNEL}', '')`);
const FOREIGN_KEY_VIOLATION = '23503';
const pgCode = (err: unknown) => (err as { code?: string } | null)?.code;

@Injectable()
export class QueueService {
  constructor(private readonly db: DbService) {}

  /** The kiosk: next number of that service, today. */
  async take(serviceId: number): Promise<TicketView> {
    const id = await this.db.tx(async (c) => {
      // ponytail: count-then-insert, so a burst can overshoot the cap by a few. Fine for a cap.
      const today = await c.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM tickets WHERE day = fila_today()`,
      );
      if (today.rows[0].total >= DAILY_TICKET_LIMIT) {
        throw new HttpException(
          'Se alcanzó el límite de tickets de hoy en esta demo.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      try {
        // One statement: the upsert locks the sequence row, so two kiosks can't get the same number.
        const created = await c.query<{ id: string }>(
          `WITH seq AS (
             INSERT INTO ticket_sequences (service_id, day, last) VALUES ($1, fila_today(), 1)
             ON CONFLICT (service_id, day) DO UPDATE SET last = ticket_sequences.last + 1
             RETURNING last
           )
           INSERT INTO tickets (service_id, day, number)
           SELECT $1, fila_today(), last FROM seq
           RETURNING id`,
          [serviceId],
        );
        await notify(c);
        return created.rows[0].id;
      } catch (err) {
        if (pgCode(err) === FOREIGN_KEY_VIOLATION)
          throw new NotFoundException('Ese servicio no existe.');
        throw err;
      }
    });
    return (await this.view(id))!;
  }

  async ticket(id: string): Promise<TicketView> {
    const ticket = await this.view(id);
    if (!ticket) throw new NotFoundException('Ese ticket no existe.');
    return ticket;
  }

  /**
   * A counter is free: close what it was attending and claim the next ticket.
   * Returns null when nobody is waiting.
   */
  async callNext(counterId: number): Promise<TicketView | null> {
    const id = await this.db.tx(async (c) => {
      // Locking the counter's row serializes two "next" clicks for the same counter.
      const counter = await c.query(
        `SELECT 1 FROM counters WHERE id = $1 FOR UPDATE`,
        [counterId],
      );
      if (!counter.rowCount)
        throw new NotFoundException('Esa ventanilla no existe.');

      await c.query(
        `UPDATE tickets SET status = 'served', finished_at = clock_timestamp()
         WHERE counter_id = $1 AND status = 'called'`,
        [counterId],
      );
      // FOR UPDATE SKIP LOCKED is what lets several counters call at the same instant: each one
      // locks the first waiting ticket nobody else is claiming and moves on. Without the lock,
      // every counter reads the same first row and calls it (the e2e test catches that: 40 tickets
      // get called 87 times). A plain FOR UPDATE would be correct, but counters would wait in line.
      const next = await c.query<{ id: string }>(
        `UPDATE tickets t SET status = 'called', counter_id = $1, called_at = clock_timestamp()
         WHERE t.id = (
           SELECT w.id
           FROM tickets w JOIN services s ON s.id = w.service_id
           WHERE w.day = fila_today() AND w.status = 'waiting'
           ORDER BY s.priority DESC, w.created_at, w.number
           FOR UPDATE OF w SKIP LOCKED
           LIMIT 1
         )
         RETURNING t.id`,
        [counterId],
      );
      await notify(c);
      return next.rows[0]?.id ?? null;
    });
    return id ? this.view(id) : null;
  }

  /** Close the ticket a counter is attending, without calling another. */
  async finish(counterId: number, outcome: Outcome): Promise<TicketView> {
    const id = await this.db.tx(async (c) => {
      const done = await c.query<{ id: string }>(
        `UPDATE tickets SET status = $2, finished_at = clock_timestamp()
         WHERE counter_id = $1 AND status = 'called'
         RETURNING id`,
        [counterId, outcome],
      );
      if (!done.rows[0])
        throw new ConflictException(
          'Esa ventanilla no está atendiendo a nadie.',
        );
      await notify(c);
      return done.rows[0].id;
    });
    return (await this.view(id))!;
  }

  /** Everything the public screen shows, for today. */
  async board(): Promise<Board> {
    const db = this.db.pool;
    const [services, counters, recent, stats, queue] = await Promise.all([
      db.query<{ id: number; prefix: string; name: string; waiting: number }>(
        `SELECT s.id, s.prefix, s.name, count(t.id)::int AS waiting
         FROM services s
         LEFT JOIN tickets t ON t.service_id = s.id AND t.day = fila_today() AND t.status = 'waiting'
         GROUP BY s.id
         ORDER BY s.priority DESC, s.id`,
      ),
      db.query<{
        id: number;
        name: string;
        prefix: string | null;
        number: number | null;
        called_at: Date | null;
      }>(
        `SELECT c.id, c.name, s.prefix, t.number, t.called_at
         FROM counters c
         LEFT JOIN tickets t ON t.counter_id = c.id AND t.status = 'called' AND t.day = fila_today()
         LEFT JOIN services s ON s.id = t.service_id
         ORDER BY c.id`,
      ),
      db.query<{
        prefix: string;
        number: number;
        counter: string;
        called_at: Date;
      }>(
        `SELECT s.prefix, t.number, c.name AS counter, t.called_at
         FROM tickets t
         JOIN services s ON s.id = t.service_id
         JOIN counters c ON c.id = t.counter_id
         WHERE t.day = fila_today() AND t.called_at IS NOT NULL
         ORDER BY t.called_at DESC
         LIMIT 6`,
      ),
      db.query<{
        waiting: number;
        served: number;
        avg_wait_seconds: number | null;
      }>(
        `SELECT count(*) FILTER (WHERE status = 'waiting')::int AS waiting,
                count(*) FILTER (WHERE status = 'served')::int AS served,
                round(extract(epoch FROM avg(called_at - created_at)))::int AS avg_wait_seconds
         FROM tickets
         WHERE day = fila_today()`,
      ),
      // Same order as callNext, so the page shows the line as it will be called.
      db.query<{ prefix: string; number: number }>(
        `SELECT s.prefix, w.number
         FROM tickets w JOIN services s ON s.id = w.service_id
         WHERE w.day = fila_today() AND w.status = 'waiting'
         ORDER BY s.priority DESC, w.created_at, w.number
         LIMIT 30`,
      ),
    ]);
    return {
      services: services.rows,
      counters: counters.rows.map((c) => ({
        id: c.id,
        name: c.name,
        ticket:
          c.prefix && c.number !== null ? ticketCode(c.prefix, c.number) : null,
        calledAt: c.called_at?.toISOString() ?? null,
      })),
      recent: recent.rows.map((r) => ({
        ticket: ticketCode(r.prefix, r.number),
        counter: r.counter,
        calledAt: r.called_at.toISOString(),
      })),
      queue: queue.rows.map((w) => ticketCode(w.prefix, w.number)),
      stats: {
        waiting: stats.rows[0].waiting,
        served: stats.rows[0].served,
        avgWaitSeconds: stats.rows[0].avg_wait_seconds,
      },
    };
  }

  private async view(id: string): Promise<TicketView | null> {
    const { rows } = await this.db.pool.query<{
      id: string;
      prefix: string;
      number: number;
      service: string;
      status: TicketStatus;
      counter: string | null;
      created_at: Date;
      ahead: number;
      avg_service_seconds: number | null;
      counters: number;
    }>(
      // "ahead" mirrors the ORDER BY of callNext: higher priority first, then arrival order.
      `SELECT t.id, s.prefix, t.number, s.name AS service, t.status, c.name AS counter, t.created_at,
              (SELECT count(*)::int
               FROM tickets w JOIN services ws ON ws.id = w.service_id
               WHERE w.day = t.day AND w.status = 'waiting'
                 AND (ws.priority > s.priority
                      OR (ws.priority = s.priority AND (w.created_at, w.number) < (t.created_at, t.number)))
              ) AS ahead,
              (SELECT extract(epoch FROM avg(finished_at - called_at))::float8
               FROM tickets WHERE day = t.day AND status = 'served') AS avg_service_seconds,
              (SELECT count(*)::int FROM counters) AS counters
       FROM tickets t
       JOIN services s ON s.id = t.service_id
       LEFT JOIN counters c ON c.id = t.counter_id
       WHERE t.id = $1`,
      [id],
    );
    const t = rows[0];
    if (!t) return null;
    const waiting = t.status === 'waiting';
    return {
      id: t.id,
      code: ticketCode(t.prefix, t.number),
      service: t.service,
      status: t.status,
      counter: t.counter,
      ahead: waiting ? t.ahead : 0,
      etaMinutes: waiting
        ? etaMinutes(t.ahead, t.avg_service_seconds, t.counters)
        : null,
      createdAt: t.created_at.toISOString(),
    };
  }
}
