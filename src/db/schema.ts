/**
 * The whole schema, idempotent: safe to run on every deploy and before every test run.
 * ponytail: one file and no migration tool. Add one when the schema needs its second version.
 */
export const SCHEMA_SQL = `
BEGIN;
-- Two deploys starting at once must not race on CREATE ... IF NOT EXISTS.
SELECT pg_advisory_xact_lock(726001);

-- A "day" is a calendar day in Lima: numbering restarts and the queue empties at local midnight.
CREATE OR REPLACE FUNCTION fila_today() RETURNS date
  LANGUAGE sql STABLE AS $$ SELECT (now() AT TIME ZONE 'America/Lima')::date $$;

CREATE TABLE IF NOT EXISTS services (
  id       smallint PRIMARY KEY,
  prefix   char(1)  NOT NULL UNIQUE,
  name     text     NOT NULL,
  priority smallint NOT NULL DEFAULT 0 -- higher is called first
);

CREATE TABLE IF NOT EXISTS counters (
  id   smallint PRIMARY KEY,
  name text     NOT NULL
);

-- Last number handed out per service and day. Its row lock is what serializes numbering.
CREATE TABLE IF NOT EXISTS ticket_sequences (
  service_id smallint NOT NULL REFERENCES services,
  day        date     NOT NULL,
  last       integer  NOT NULL,
  PRIMARY KEY (service_id, day)
);

CREATE TABLE IF NOT EXISTS tickets (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id  smallint    NOT NULL REFERENCES services,
  day         date        NOT NULL,
  number      integer     NOT NULL,
  status      text        NOT NULL DEFAULT 'waiting'
              CHECK (status IN ('waiting', 'called', 'served', 'no_show')),
  counter_id  smallint    REFERENCES counters,
  -- clock_timestamp(), not now(): the row is stamped after its number is locked in, so within a
  -- service the creation order always matches the number order, even across transactions.
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  called_at   timestamptz,
  finished_at timestamptz,
  UNIQUE (service_id, day, number)
);

CREATE INDEX IF NOT EXISTS tickets_waiting_idx ON tickets (day, created_at) WHERE status = 'waiting';
-- A counter attends one ticket at a time; the database refuses anything else.
CREATE UNIQUE INDEX IF NOT EXISTS tickets_one_called_per_counter ON tickets (counter_id) WHERE status = 'called';

INSERT INTO services (id, prefix, name, priority) VALUES
  (1, 'P', 'Preferencial', 10),
  (2, 'C', 'Caja', 0),
  (3, 'A', 'Atención al cliente', 0)
ON CONFLICT (id) DO NOTHING;

INSERT INTO counters (id, name) VALUES
  (1, 'Ventanilla 1'),
  (2, 'Ventanilla 2'),
  (3, 'Ventanilla 3')
ON CONFLICT (id) DO NOTHING;
COMMIT;
`;

export async function applySchema(db: {
  query(sql: string): Promise<unknown>;
}): Promise<void> {
  await db.query(SCHEMA_SQL);
}
