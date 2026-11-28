/** bcrypt truncates after 72 bytes; reject longer passwords explicitly. */
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_MIN_LENGTH = 6;
export const PASSWORD_WHITESPACE_ONLY_MSG = 'Password cannot be blank or only spaces';
export const PASSWORD_TOO_LONG_MSG = `Password must be at most ${PASSWORD_MAX_BYTES} bytes`;

export function passwordByteLength(password) {
  return Buffer.byteLength(String(password ?? ''), 'utf8');
}

export function isPasswordWithinByteLimit(password) {
  return passwordByteLength(password) <= PASSWORD_MAX_BYTES;
}

/** Reject passwords that contain no non-whitespace character. */
export function passwordHasNonWhitespace(password) {
  return /\S/.test(String(password ?? ''));
}

export const NAME_MAX_LENGTH = 100;

/** Lowercase + trim only — no Gmail dot/+tag rewriting. */
export function normalizeAuthEmail(email) {
  return String(email ?? '').trim().toLowerCase();
}
