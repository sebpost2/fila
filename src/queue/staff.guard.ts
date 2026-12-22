import { timingSafeEqual } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';

const sameKey = (given: string, expected: string) => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Counter actions (call next, finish) need the staff key in `x-staff-key`.
 * The public demo sets DEMO_OPEN_STAFF=true so visitors can play the counter; closed is the default.
 */
@Injectable()
export class StaffGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (process.env.DEMO_OPEN_STAFF === 'true') return true;
    const expected = process.env.STAFF_KEY;
    const given = context
      .switchToHttp()
      .getRequest<Request>()
      .header('x-staff-key');
    if (!expected || !given || !sameKey(given, expected)) {
      throw new UnauthorizedException('Falta la clave de ventanilla.');
    }
    return true;
  }
}
