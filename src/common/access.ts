import { timingSafeEqual, createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { BadRequestException, Inject, Injectable, UnauthorizedException, type CanActivate, type ExecutionContext, type PipeTransform } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import type { ZodType } from 'zod';
import { CONFIG, type Config } from '../config.js';

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Only the website may call this service. It sends BACKEND_KEY in x-yaffah-key. */
@Injectable()
export class KeyGuard implements CanActivate {
  constructor(@Inject(CONFIG) private readonly config: Config) {}
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!this.config.BACKEND_KEY || req.path === '/health') return true;
    if (timingSafeEqual(digest(req.get('x-yaffah-key') ?? ''), digest(this.config.BACKEND_KEY))) return true;
    throw new UnauthorizedException();
  }
}

/** The shopper's address, passed on by the website. KeyGuard runs first, so it can be trusted in production. */
export function clientIp(req: Request): string {
  const ip = req.get('x-client-ip')?.trim() ?? '';
  return isIP(ip) ? ip : req.ip ?? 'unknown';
}

@Injectable()
export class ClientThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, unknown>) { return clientIp(req as unknown as Request); }
}

export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}
  transform(v: unknown): T {
    const r = this.schema.safeParse(v);
    if (r.success) return r.data;
    throw new BadRequestException(r.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).slice(0, 5));
  }
}
