import rateLimit from 'express-rate-limit';

const isDev = process.env.NODE_ENV !== 'production';

const base = { standardHeaders: true, legacyHeaders: false };

/** Global limiter — covers every route. Very permissive; just blocks floods. */
export const globalLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: isDev ? 2000 : 600,
  message: { error: { message: 'Too many requests. Please wait a moment.', code: 'RATE_LIMIT' } },
});

/**
 * Login limiter.
 *
 * Production: 20 attempts per 15 min.
 * Development: 200 attempts per 15 min — enough for all local testing.
 */
export const loginLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: isDev ? 200 : 20,
  message: { error: { message: 'Too many login attempts. Please wait and try again.', code: 'RATE_LIMIT' } },
});

/**
 * Registration limiter.
 *
 * Registration is naturally less frequent than login. A lower limit is fine.
 * skipFailedRequests: true so that validation errors (400) or duplicate-email
 * errors (409) during development don't consume slots.
 *
 * Production: 10 registrations per hour per IP.
 * Development: 100 per hour.
 */
export const registerLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,  // 1 hour window
  limit: isDev ? 100 : 10,
  skipFailedRequests: true,  // 400/409 responses don't count toward the limit
  message: { error: { message: 'Too many registration attempts. Please try again later.', code: 'RATE_LIMIT' } },
});

/**
 * Keep the old name as an alias so any code still importing authLimiter
 * continues to compile. It now points at loginLimiter.
 * @deprecated Use loginLimiter or registerLimiter directly.
 */
export const authLimiter = loginLimiter;

/** AI session limiter — unchanged. */
export const aiLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: 90,
  message: { error: { message: 'Too many assistant requests. Please wait a moment.', code: 'RATE_LIMIT' } },
});

export const databaseRetryLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: isDev ? 5 : 2,
  message: { error: { message: 'Too many database retry requests. Please wait before trying again.', code: 'RATE_LIMIT' } },
});
