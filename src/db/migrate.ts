// Applies the schema: `npm run db:migrate`. Runs at deploy time, never while serving requests.
import { Client } from 'pg';
import { applySchema } from './schema.js';

// DDL goes over a direct connection when the host also offers a pooled one (Neon does).
const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');

const client = new Client({ connectionString: url });
await client.connect();
try {
  await applySchema(client);
  console.log('schema applied');
} finally {
  await client.end();
}
