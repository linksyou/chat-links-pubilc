import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RATE_LIMIT_METADATA_KEY, RateLimitOptions } from './rate-limit.decorator';

type RateLimitRequest = {
  ip?: string;
  socket?: { remoteAddress?: string };
  headers: Record<string, string | string[] | undefined>;
  user?: { sub?: string };
};

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, number[]>();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const options = this.reflector.getAllAndOverride<RateLimitOptions>(
      RATE_LIMIT_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!options) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RateLimitRequest>();
    const key = this.createKey(options, request);
    const now = Date.now();
    const windowStart = now - options.windowMs;
    const hits = (this.buckets.get(key) ?? []).filter((timestamp) => timestamp > windowStart);

    if (hits.length >= options.points) {
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please retry later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    hits.push(now);
    this.buckets.set(key, hits);
    this.prune(now);
    return true;
  }

  private createKey(options: RateLimitOptions, request: RateLimitRequest) {
    const identity = request.user?.sub ?? this.clientIp(request);
    return `${options.keyPrefix ?? 'global'}:${identity}`;
  }

  private clientIp(request: RateLimitRequest) {
    const forwardedFor = request.headers['x-forwarded-for'];
    const firstForwarded = Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor;
    return firstForwarded?.split(',')[0]?.trim() || request.ip || request.socket?.remoteAddress || 'unknown';
  }

  private prune(now: number) {
    if (this.buckets.size < 1000) {
      return;
    }

    for (const [key, hits] of this.buckets) {
      const newest = hits[hits.length - 1] ?? 0;
      if (now - newest > 60 * 60 * 1000) {
        this.buckets.delete(key);
      }
    }
  }
}