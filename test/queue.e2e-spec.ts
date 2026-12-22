// Runs against a real PostgreSQL (Testcontainers): the guarantees under test are the database's
// locks, so a mock would prove nothing. Needs Docker running.
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { DbService } from '../src/db/db.service.js';
import { applySchema } from '../src/db/schema.js';
import {
  DAILY_TICKET_LIMIT,
  QueueService,
} from '../src/queue/queue.service.js';
import { configure } from '../src/setup.js';

const STAFF_KEY = 'clave-de-prueba';
const CAJA = 2;
const ATENCION = 3;
const PREFERENCIAL = 1;

let container: StartedPostgreSqlContainer;
let app: NestExpressApplication;
let db: DbService;
let queue: QueueService;

const http = () => request(app.getHttpServer());
const asStaff = (req: request.Test) => req.set('x-staff-key', STAFF_KEY);

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:16-alpine').start();
  process.env.DATABASE_URL = container.getConnectionUri();
  process.env.STAFF_KEY = STAFF_KEY;
  delete process.env.DATABASE_URL_UNPOOLED;

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  app = moduleRef.createNestApplication<NestExpressApplication>();
  configure(app);
  await app.listen(0);

  db = app.get(DbService);
  queue = app.get(QueueService);
  await applySchema(db.pool);
  // The seed has three counters; the concurrency test wants ten.
  await db.pool.query(
    `INSERT INTO counters (id, name) SELECT g, 'Ventanilla ' || g FROM generate_series(4, 10) g`,
  );
});

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

beforeEach(async () => {
  delete process.env.DEMO_OPEN_STAFF;
  await db.pool.query('TRUNCATE tickets, ticket_sequences');
});

describe('taking a ticket', () => {
  it('numbers each service on its own, starting at 1', async () => {
    expect((await queue.take(CAJA)).code).toBe('C-001');
    expect((await queue.take(CAJA)).code).toBe('C-002');
    expect((await queue.take(ATENCION)).code).toBe('A-001');
  });

  it('hands out consecutive numbers when 30 kiosks take one at the same instant', async () => {
    const tickets = await Promise.all(
      Array.from({ length: 30 }, () => queue.take(CAJA)),
    );

    const codes = tickets.map((t) => t.code).sort();
    expect(codes).toEqual(
      Array.from(
        { length: 30 },
        (_, i) => `C-${String(i + 1).padStart(3, '0')}`,
      ),
    );
  });

  it('restarts the numbering every day and leaves yesterday out of the queue', async () => {
    await db.pool.query(
      `INSERT INTO ticket_sequences (service_id, day, last) VALUES ($1, fila_today() - 1, 57)`,
      [CAJA],
    );
    await db.pool.query(
      `INSERT INTO tickets (service_id, day, number) VALUES ($1, fila_today() - 1, 57)`,
      [CAJA],
    );

    expect(await queue.callNext(1)).toBeNull();
    expect((await queue.take(CAJA)).code).toBe('C-001');
    expect((await queue.board()).stats.waiting).toBe(1);
  });

  it('stops at the daily limit', async () => {
    await db.pool.query(
      `INSERT INTO tickets (service_id, day, number) SELECT $1, fila_today(), g FROM generate_series(1, $2::int) g`,
      [CAJA, DAILY_TICKET_LIMIT],
    );

    await expect(queue.take(ATENCION)).rejects.toMatchObject({ status: 429 });
  });

  it('answers over HTTP and validates the body', async () => {
    const created = await http()
      .post('/api/tickets')
      .send({ serviceId: CAJA })
      .expect(201);
    expect(created.body).toMatchObject({
      code: 'C-001',
      service: 'Caja',
      status: 'waiting',
      ahead: 0,
    });

    await http().post('/api/tickets').send({ serviceId: 'caja' }).expect(400);
    await http().post('/api/tickets').send({}).expect(400);
    await http().post('/api/tickets').send({ serviceId: 99 }).expect(404);
  });
});

describe('calling the next ticket', () => {
  it('never gives the same ticket to two counters', async () => {
    const taken = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        queue.take([CAJA, ATENCION, PREFERENCIAL][i % 3]),
      ),
    );

    // Ten counters, each calling "next" as fast as it can until the queue is empty.
    const callUntilEmpty = async (counterId: number) => {
      const called: string[] = [];
      for (
        let t = await queue.callNext(counterId);
        t;
        t = await queue.callNext(counterId)
      )
        called.push(t.id);
      return called;
    };
    const called = (
      await Promise.all(
        Array.from({ length: 10 }, (_, i) => callUntilEmpty(i + 1)),
      )
    ).flat();

    expect(called).toHaveLength(40);
    expect(new Set(called)).toEqual(new Set(taken.map((t) => t.id)));
    expect((await queue.board()).stats.waiting).toBe(0);
  });

  it('gives five tickets to ten counters that call at once: five get one, five get none', async () => {
    await Promise.all(Array.from({ length: 5 }, () => queue.take(CAJA)));

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => queue.callNext(i + 1)),
    );

    const called = results.filter((t) => t !== null).map((t) => t.code);
    expect(called.sort()).toEqual([
      'C-001',
      'C-002',
      'C-003',
      'C-004',
      'C-005',
    ]);
    expect(results.filter((t) => t === null)).toHaveLength(5);
  });

  it('calls preferential first, then the rest in order of arrival', async () => {
    await queue.take(CAJA);
    await queue.take(ATENCION);
    await queue.take(PREFERENCIAL);
    await queue.take(CAJA);

    const order = [];
    for (let i = 0; i < 4; i++) order.push((await queue.callNext(1))!.code);

    expect(order).toEqual(['P-001', 'C-001', 'A-001', 'C-002']);
  });

  it('closes the ticket the counter was attending', async () => {
    const first = await queue.take(CAJA);
    await queue.take(CAJA);

    await queue.callNext(1);
    const second = await queue.callNext(1);

    expect(second).toMatchObject({
      code: 'C-002',
      status: 'called',
      counter: 'Ventanilla 1',
    });
    expect(await queue.ticket(first.id)).toMatchObject({
      status: 'served',
      etaMinutes: null,
    });
  });

  it('answers over HTTP with the ticket, or null on an empty queue', async () => {
    await queue.take(CAJA);

    const called = await asStaff(http().post('/api/counters/2/next')).expect(
      200,
    );
    expect(called.body.ticket).toMatchObject({
      code: 'C-001',
      counter: 'Ventanilla 2',
    });

    const empty = await asStaff(http().post('/api/counters/3/next')).expect(
      200,
    );
    expect(empty.body).toEqual({ ticket: null });

    await asStaff(http().post('/api/counters/99/next')).expect(404);
    await asStaff(http().post('/api/counters/abc/next')).expect(400);
  });
});

describe('finishing a ticket', () => {
  it('marks a no-show and frees the counter', async () => {
    const ticket = await queue.take(CAJA);
    await queue.callNext(1);

    const done = await asStaff(http().post('/api/counters/1/finish'))
      .send({ outcome: 'no_show' })
      .expect(200);

    expect(done.body).toMatchObject({ id: ticket.id, status: 'no_show' });
    expect((await queue.board()).counters[0].ticket).toBeNull();
  });

  it('refuses when the counter is attending nobody, or the outcome is unknown', async () => {
    await asStaff(http().post('/api/counters/1/finish'))
      .send({ outcome: 'served' })
      .expect(409);
    await asStaff(http().post('/api/counters/1/finish'))
      .send({ outcome: 'lost' })
      .expect(400);
  });
});

describe('the staff key', () => {
  it('is required for counter actions', async () => {
    await http().post('/api/counters/1/next').expect(401);
    await http()
      .post('/api/counters/1/next')
      .set('x-staff-key', 'otra-clave')
      .expect(401);
    await http()
      .post('/api/counters/1/finish')
      .send({ outcome: 'served' })
      .expect(401);
  });

  it('is waived when the demo opens the counters to visitors', async () => {
    process.env.DEMO_OPEN_STAFF = 'true';
    await http().post('/api/counters/1/next').expect(200);
  });
});

describe('following a ticket', () => {
  it('reports how many are ahead and an estimate', async () => {
    await queue.take(CAJA);
    await queue.take(CAJA);
    const mine = await queue.take(CAJA);

    // 2 people ahead x 180 s by default, over the 10 counters of this test = 36 s.
    const before = await http().get(`/api/tickets/${mine.id}`).expect(200);
    expect(before.body).toMatchObject({
      code: 'C-003',
      ahead: 2,
      etaMinutes: 1,
    });

    // A preferential ticket arrives later and still goes first.
    await queue.take(PREFERENCIAL);
    const after = await http().get(`/api/tickets/${mine.id}`).expect(200);
    expect(after.body.ahead).toBe(3);
  });

  it('answers 404 for an unknown ticket and 400 for a malformed id', async () => {
    await http()
      .get('/api/tickets/3f2b8a52-7c1d-4e7a-9f39-0a1b2c3d4e5f')
      .expect(404);
    await http().get('/api/tickets/123').expect(400);
  });
});

describe('the board', () => {
  it('shows who is waiting, who is being attended and the last calls', async () => {
    await queue.take(CAJA);
    await queue.take(CAJA);
    await queue.take(ATENCION);
    await queue.callNext(2);

    const { body } = await http().get('/api/board').expect(200);

    expect(body.services).toEqual([
      { id: PREFERENCIAL, prefix: 'P', name: 'Preferencial', waiting: 0 },
      { id: CAJA, prefix: 'C', name: 'Caja', waiting: 1 },
      { id: ATENCION, prefix: 'A', name: 'Atención al cliente', waiting: 1 },
    ]);
    expect(body.counters[1]).toMatchObject({
      id: 2,
      name: 'Ventanilla 2',
      ticket: 'C-001',
    });
    expect(body.recent).toMatchObject([
      { ticket: 'C-001', counter: 'Ventanilla 2' },
    ]);
    expect(body.queue).toEqual(['C-002', 'A-001']);
    expect(body.stats).toMatchObject({ waiting: 2, served: 0 });
  });

  it('pushes the new board to an open stream when a ticket is taken', async () => {
    const abort = new AbortController();
    const response = await fetch(`${await app.getUrl()}/api/board/stream`, {
      signal: abort.signal,
    });
    expect(response.headers.get('content-type')).toContain('text/event-stream');

    const reader = response
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    let received = '';
    const readUntil = async (text: string) => {
      while (!received.includes(text)) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`stream closed before "${text}"`);
        received += value;
      }
    };

    try {
      await readUntil('"waiting":0'); // the board as it is on connecting
      await queue.take(CAJA);
      await readUntil('"stats":{"waiting":1'); // pushed by Postgres NOTIFY, no polling
    } finally {
      abort.abort();
    }
  });
});

describe('the service', () => {
  it('reports its status', async () => {
    const { body } = await http().get('/api/status').expect(200);
    expect(body).toEqual({ status: 'ok' });
  });

  // Last on purpose: it uses up this client's budget for the minute.
  it('rate-limits one visitor taking tickets', async () => {
    const statuses = [];
    for (let i = 0; i < 21; i++) {
      statuses.push(
        (await http().post('/api/tickets').send({ serviceId: CAJA })).status,
      );
    }
    expect(statuses).toContain(429);
  });
});
