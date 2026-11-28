import crypto from 'crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import { body, validationResult } from 'express-validator';
import User from '../models/User.js';
import { protect } from '../middleware/auth.js';
import { getJwtSecret } from '../utils/jwtConfig.js';
import { sendServerError } from '../utils/apiResponse.js';
import { authRateLimiter } from '../middleware/rateLimit.js';
import { isMailConfigured, sendPasswordResetEmail } from '../utils/mailer.js';
import { mergePreferences, toPublicUser } from '../utils/userPreferences.js';
import {
  NAME_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_TOO_LONG_MSG,
  PASSWORD_WHITESPACE_ONLY_MSG,
  isPasswordWithinByteLimit,
  normalizeAuthEmail,
  passwordHasNonWhitespace,
} from '../utils/passwordLimits.js';

const router = express.Router();


const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
const GENERIC_FORGOT_MSG =
  'If an account exists for that email, password reset instructions have been sent.';

const signToken = (userId, tokenVersion = 0) =>
  jwt.sign({ userId, tv: tokenVersion ?? 0 }, getJwtSecret(), { expiresIn: '7d' });

function hashResetToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function frontendOrigin() {
  return (
    process.env.FRONTEND_ORIGIN ||
    process.env.CLIENT_ORIGIN ||
    'http://127.0.0.1:5173'
  )
    .split(',')[0]
    .trim()
    .replace(/\/$/, '');
}

/** Validate email format without Gmail-specific normalizeEmail rewriting. */
const emailValidators = [
  body('email')
    .trim()
    .notEmpty()
    .withMessage('Please enter a valid email address')
    .isEmail()
    .withMessage('Please enter a valid email address')
    .customSanitizer((value) => normalizeAuthEmail(value)),
];

const passwordValidators = [
  body('password')
    .custom((value) => {
      if (!passwordHasNonWhitespace(value)) {
        throw new Error(PASSWORD_WHITESPACE_ONLY_MSG);
      }
      return true;
    })
    .isLength({ min: PASSWORD_MIN_LENGTH })
    .withMessage(`Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
    .custom((value) => {
      if (!isPasswordWithinByteLimit(value)) {
        throw new Error(PASSWORD_TOO_LONG_MSG);
      }
      return true;
    }),
];

router.post(
  '/register',
  authRateLimiter,
  [
    body('name')
      .trim()
      .notEmpty()
      .withMessage('Name is required')
      .isLength({ max: NAME_MAX_LENGTH })
      .withMessage(`Name must be at most ${NAME_MAX_LENGTH} characters`),
    ...emailValidators,
    ...passwordValidators,
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }
    const { name, email, password } = req.body;
    try {
      const existing = await User.findOne({ email });
      if (existing) return res.status(400).json({ message: 'Email already registered' });
      const user = await User.create({ name, email, password });
      const token = signToken(user._id, user.tokenVersion);
      res.status(201).json({
        user: toPublicUser(user),
        token,
      });
    } catch (err) {
      sendServerError(res, err, 'Registration failed');
    }
  }
);

router.post(
  '/login',
  authRateLimiter,
  [
    ...emailValidators,
    body('password').notEmpty().withMessage('Password is required'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }
    const { email, password } = req.body;
    try {
      // Reject oversized passwords before bcrypt (which would truncate to 72 bytes)
      if (!isPasswordWithinByteLimit(password)) {
        return res.status(401).json({ message: 'Invalid email or password' });
      }

      const user = await User.findOne({ email }).select('+password');
      if (!user) return res.status(401).json({ message: 'Invalid email or password' });
      const match = await user.comparePassword(password);
      if (!match) return res.status(401).json({ message: 'Invalid email or password' });
      const token = signToken(user._id, user.tokenVersion);
      res.json({
        user: toPublicUser(user),
        token,
      });
    } catch (err) {
      sendServerError(res, err, 'Login failed');
    }
  }
);

router.get('/me', protect, async (req, res) => {
  try {
    res.json({ user: toPublicUser(req.user) });
  } catch (err) {
    sendServerError(res, err, 'Could not load profile');
  }
});

router.patch(
  '/me',
  protect,
  [
    body('name')
      .optional()
      .trim()
      .notEmpty()
      .withMessage('Name cannot be empty')
      .isLength({ max: NAME_MAX_LENGTH })
      .withMessage(`Name must be at most ${NAME_MAX_LENGTH} characters`),
    body('preferences').optional().isObject().withMessage('Preferences must be an object'),
    body('preferences.timezone').optional().isString().isLength({ max: 64 }),
    body('preferences.theme')
      .optional()
      .isIn(['light', 'dark', 'system'])
      .withMessage('Theme must be light, dark, or system'),
    body('preferences.pomodoroDefaults').optional().isObject(),
    body('preferences.prayerPrefs').optional().isObject(),
    body('preferences.notificationPrefs').optional().isObject(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    try {
      const user = await User.findById(req.user._id);
      if (!user) return res.status(401).json({ message: 'User not found' });

      if (req.body.name !== undefined) {
        user.name = req.body.name;
      }
      if (req.body.preferences !== undefined) {
        user.preferences = mergePreferences(user.preferences, req.body.preferences);
        user.markModified('preferences');
      }

      await user.save();
      res.json({ user: toPublicUser(user) });
    } catch (err) {
      sendServerError(res, err, 'Could not update profile');
    }
  }
);

router.post(
  '/forgot-password',
  authRateLimiter,
  emailValidators,
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email } = req.body;
    const payload = { message: GENERIC_FORGOT_MSG };

    try {
      const user = await User.findOne({ email });
      if (user) {
        const rawToken = crypto.randomBytes(32).toString('hex');
        user.passwordResetToken = hashResetToken(rawToken);
        user.passwordResetExpires = new Date(Date.now() + RESET_TOKEN_TTL_MS);
        await user.save();

        const resetUrl = `${frontendOrigin()}/reset-password?token=${rawToken}`;

        if (isMailConfigured()) {
          try {
            await sendPasswordResetEmail({ to: email, resetUrl });
          } catch (mailErr) {
            // eslint-disable-next-line no-console
            console.error('[auth] Failed to send password reset email:', mailErr);
            // Still return generic success — do not leak mail failures to clients
          }
        } else if (process.env.NODE_ENV === 'production') {
          // eslint-disable-next-line no-console
          console.warn(
            '[auth] SMTP is not configured; password reset email was not sent. Set SMTP_* env vars.'
          );
        } else {
          // eslint-disable-next-line no-console
          console.info(`[auth] Password reset link for ${email}: ${resetUrl}`);
        }

        if (process.env.NODE_ENV !== 'production') {
          payload.resetToken = rawToken;
        }
      }

      res.json(payload);
    } catch (err) {
      sendServerError(res, err, 'Could not process password reset request');
    }
  }
);

router.post(
  '/reset-password',
  authRateLimiter,
  [
    body('token').trim().notEmpty().withMessage('Reset token is required'),
    ...passwordValidators,
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { token, password } = req.body;
    try {
      const hashed = hashResetToken(token);
      const user = await User.findOne({
        passwordResetToken: hashed,
        passwordResetExpires: { $gt: new Date() },
      }).select('+passwordResetToken +passwordResetExpires');

      if (!user) {
        return res.status(400).json({ message: 'This reset link is invalid or has expired' });
      }

      user.password = password;
      user.passwordResetToken = undefined;
      user.passwordResetExpires = undefined;
      user.tokenVersion = (user.tokenVersion || 0) + 1;
      await user.save();

      res.json({ message: 'Password has been reset. You can sign in with your new password.' });
    } catch (err) {
      sendServerError(res, err, 'Could not reset password');
    }
  }
);

router.post('/logout', async (req, res) => {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (token) {
    try {
      const decoded = jwt.verify(token, getJwtSecret());
      if (decoded?.userId) {
        await User.findByIdAndUpdate(decoded.userId, { $inc: { tokenVersion: 1 } });
      }
    } catch {
      // Invalid/expired token — still succeed so the client can clear locally
    }
  }

  res.json({ message: 'Logged out' });
});

export default router;
