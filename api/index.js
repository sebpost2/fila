// Vercel entry: the built Nest app as one function, with the page served from the CDN
// (see vercel.json). Locally and in Docker, src/main.ts runs instead.
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import { AppModule } from '../dist/app.module.js';
import { configure } from '../dist/setup.js';

async function boot() {
  // The adapter is passed explicitly so Vercel's file tracing sees the import.
  const app = await NestFactory.create(AppModule, new ExpressAdapter());
  configure(app);
  await app.init();
  return app.getHttpAdapter().getInstance();
}

// Started once per instance, shared by every request it serves.
const ready = boot();

export default async function handler(req, res) {
  (await ready)(req, res);
}
