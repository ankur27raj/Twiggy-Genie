import type { NextFunction, Request, Response } from "express";

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  /** Logical name included in error messages / logs */
  name: string;
  /** Window length in milliseconds */
  windowMs: number;
  /** Max allowed requests per key within windowMs */
  max: number;
  /** Optional custom key extractor (defaults to client IP) */
  keyFn?: (req: Request) => string;
}

/**
 * Lightweight fixed-window in-memory rate limiter (zero external deps, ideal for a single
 * Render Node instance). Sets standard RateLimit-* and Retry-After headers on 429 responses.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();

  // Periodically sweep expired buckets so memory stays bounded.
  const sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, Math.max(options.windowMs, 60_000));
  sweepTimer.unref?.();

  return function rateLimitMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    const now = Date.now();
    const rawKey = options.keyFn ? options.keyFn(req) : (req.ip || "unknown");
    const key = `${options.name}:${rawKey}`;

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.max - bucket.count);
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader("RateLimit-Limit", String(options.max));
    res.setHeader("RateLimit-Remaining", String(remaining));
    res.setHeader("RateLimit-Reset", String(retryAfterSec));

    if (bucket.count > options.max) {
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: `Too many requests to ${options.name}. Please retry in ${retryAfterSec}s.`,
          details: { retry_after_seconds: retryAfterSec },
        },
      });
      return;
    }

    next();
  };
}
