import { join } from 'node:path';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

/** Everything main.ts sets on the app, shared with the e2e tests so both run the same thing. */
export function configure(app: NestExpressApplication): void {
  app.setGlobalPrefix('api');
  // Behind one proxy (Vercel, a load balancer): rate limits must see the visitor's IP, not the proxy's.
  app.set('trust proxy', 1);
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  // The built frontend (web/ → public/), served by the same process as the API.
  app.useStaticAssets(join(import.meta.dirname, '..', 'public'));
}
