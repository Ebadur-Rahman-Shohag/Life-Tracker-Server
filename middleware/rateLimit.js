import rateLimit from 'express-rate-limit';

/** Lighter cap for all /api traffic */
export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: process.env.DISABLE_AUTH_RATE_LIMIT === '1' ? 10_000 : 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many requests' },
});

/** Stricter cap for credential endpoints only (login/register/forgot/reset) */
export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.DISABLE_AUTH_RATE_LIMIT === '1' ? 10_000 : 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many authentication attempts' },
});
