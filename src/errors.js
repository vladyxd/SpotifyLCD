/** Errors carry a stable `code` the LCD page turns into a short message. */
export class AppError extends Error {
  constructor(code, message, { retryAfterMs } = {}) {
    super(message);
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export const Codes = {
  NO_COOKIE: 'NO_COOKIE', // SP_DC missing from .env
  COOKIE_INVALID: 'COOKIE_INVALID', // Spotify says the cookie is not signed in
  SECRETS: 'SECRETS', // could not get a TOTP secret
  TOKEN_FAILED: 'TOKEN_FAILED', // token endpoint refused for another reason
  RATE_LIMITED: 'RATE_LIMITED',
  UPSTREAM: 'UPSTREAM', // Spotify 5xx / network
};
