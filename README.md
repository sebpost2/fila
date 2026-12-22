# Fila

A live queue for a waiting room. Take a ticket at the kiosk, call it from a
counter, and the board changes on every open screen without a reload.
NestJS API, PostgreSQL, React.

**Live demo:** [fila-umber.vercel.app](https://fila-umber.vercel.app). Open it in
two tabs, or on your phone too, and act in one: the other follows. The
interface is in Spanish.

## The part that is easy to get wrong

Two counters press "next" at the same instant. Each has to get a different
ticket, and neither should wait for the other.

```sql
UPDATE tickets t SET status = 'called', counter_id = $1, called_at = clock_timestamp()
WHERE t.id = (
  SELECT w.id
  FROM tickets w JOIN services s ON s.id = w.service_id
  WHERE w.day = fila_today() AND w.status = 'waiting'
  ORDER BY s.priority DESC, w.created_at, w.number
  FOR UPDATE OF w SKIP LOCKED
  LIMIT 1
)
RETURNING t.id
```

`FOR UPDATE SKIP LOCKED` makes each counter lock the first waiting ticket
nobody else is claiming. An integration test runs 10 counters at once over 40
tickets against a real PostgreSQL. With that line removed, the same test sees
the 40 tickets called 87 times. With it, exactly 40.

Two more guarantees live in the database instead of in application code:

- **Numbering.** Tickets are numbered per service and per day (`C-001`,
  `C-002`...). One upsert on the `(service, day)` row hands out the next
  number, so 30 kiosks at once get 1 to 30 with no gaps or repeats.
- **One ticket per counter.** A partial unique index refuses a second
  `called` ticket for the same counter.

## Live updates

Every change runs `NOTIFY` in the same transaction. Each server instance
keeps one `LISTEN` connection and pushes the new board to its browsers over
Server-Sent Events (`GET /api/board/stream`). The change travels through
PostgreSQL, so it reaches every screen even when another instance made it.

## Stack

- **API** (`src/`): NestJS 12, TypeScript, ESM. PostgreSQL through `pg` with
  plain SQL. Request validation with Zod, rate limiting with
  `express-rate-limit`.
- **Frontend** (`web/`): React and Vite. It imports the API's response types
  from `src/queue/types.ts`.
- **Tests**: Vitest. 6 unit tests and 20 integration tests; the integration
  tests start PostgreSQL 16 with Testcontainers.
- **CI**: GitHub Actions runs lint, type-check, both test suites and the build.

## API

| Method | Path | What it does |
| --- | --- | --- |
| `GET` | `/api/board` | The line in calling order, what each counter is attending, latest calls |
| `GET` | `/api/board/stream` | The same board as Server-Sent Events, on every change |
| `POST` | `/api/tickets` | Take a ticket: `{ "serviceId": 2 }` |
| `GET` | `/api/tickets/:id` | A ticket's status, how many are ahead, estimated wait |
| `POST` | `/api/counters/:id/next` | Close the current ticket and call the next one |
| `POST` | `/api/counters/:id/finish` | Close the current ticket: `{ "outcome": "served" }` or `"no_show"` |
| `GET` | `/api/status` | Checks the database connection |

Counter actions need the `x-staff-key` header, unless `DEMO_OPEN_STAFF=true`.

## Running it

```bash
docker compose up        # http://localhost:3000
```

For development, with reload on both sides:

```bash
docker compose up -d db
export DATABASE_URL=postgres://postgres:fila@127.0.0.1:55432/fila DEMO_OPEN_STAFF=true
npm install
npm run build && npm run db:migrate
npm run start:dev        # API on :3000
npm run web:dev          # page on :5173, in another terminal
```

## Deploy

The demo runs on Vercel with PostgreSQL on Neon. The page is served from the
CDN and the API runs as one function (`api/index.js`, routed by
`vercel.json`). `DATABASE_URL_UNPOOLED` gives `LISTEN` its direct connection,
because Neon's default URL goes through a pooler.

## Tests

```bash
npm test             # unit
npm run test:e2e     # integration; needs Docker running
```

## Configuration

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `DATABASE_URL_UNPOOLED` | Direct connection for `LISTEN` and the schema, when `DATABASE_URL` goes through a pooler |
| `STAFF_KEY` | Key for counter actions |
| `DEMO_OPEN_STAFF` | `true` lets any visitor act as a counter |

Limits for a public demo: 500 tickets a day, 20 tickets a minute per visitor,
120 requests a minute per visitor.
