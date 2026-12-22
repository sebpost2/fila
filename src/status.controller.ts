import { Controller, Get } from '@nestjs/common';
import { DbService } from './db/db.service.js';

@Controller('status')
export class StatusController {
  constructor(private readonly db: DbService) {}

  /** Named "status", not "health": ad blockers drop cross-site requests to a path called /health. */
  @Get()
  async status() {
    await this.db.pool.query('SELECT 1');
    return { status: 'ok' };
  }
}
