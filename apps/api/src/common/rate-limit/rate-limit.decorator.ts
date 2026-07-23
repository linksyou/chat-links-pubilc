import { SetMetadata } from '@nestjs/common';

export type RateLimitOptions = {
  points: number;
  windowMs: number;
  keyPrefix?: string;
};

export const RATE_LIMIT_METADATA_KEY = 'chat-link:rate-limit';

export const RateLimit = (options: RateLimitOptions) =>
  SetMetadata(RATE_LIMIT_METADATA_KEY, options);