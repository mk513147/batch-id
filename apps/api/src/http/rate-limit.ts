import { AppError } from './errors.ts';

export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export const rateLimited = () => new AppError(429, 'RATE_LIMITED', 'Too many attempts. Wait a minute and try again.');
