import { join } from 'node:path';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { rateLimit } from 'express-rate-limit';

const tooFast = {
  statusCode: 429,
  message: 'Vas muy rápido. Espera un minuto y vuelve a intentar.',
};

/** Everything main.ts sets on the app, shared with the e2e tests so both run the same thing. */
export function configure(app: NestExpressApplication): void {
  app.setGlobalPrefix('api');
  // Behind one proxy (Vercel, a load balancer): rate limits must see the visitor's IP, not the proxy's.
  app.set('trust proxy', 1);
  // ponytail: counts live in this instance's memory. Move them to Redis if several instances
  // must share one budget; per instance is enough to stop a script hammering the demo.
  app.use(
    '/api',
    rateLimit({ windowMs: 60_000, limit: 120, message: tooFast }),
  );
  app.use(
    '/api/tickets',
    rateLimit({
      windowMs: 60_000,
      limit: 20,
      message: tooFast,
      skip: (req) => req.method !== 'POST', // following a ticket is not taking one
    }),
  );
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  // The built frontend (web/ → public/), served by the same process as the API.
  app.useStaticAssets(join(import.meta.dirname, '..', 'public'));
}
