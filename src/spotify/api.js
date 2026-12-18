import { BROWSER_UA } from '../config.js';
import { AppError, Codes } from '../errors.js';
import { getToken, invalidateToken } from './token.js';

/**
 * Authorized GET with one retry on 401 (stale token). Returns the Response for
 * the caller to interpret; throws AppError for rate limits and server errors.
 */
export async function spotifyGet(url, extraHeaders = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken();
    let res;
    try {
      res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          'User-Agent': BROWSER_UA,
          'App-Platform': 'WebPlayer',
          ...extraHeaders,
        },
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      throw new AppError(Codes.UPSTREAM, `network: ${err.message}`);
    }
    if (res.status === 401 && attempt === 0) {
      invalidateToken();
      continue;
    }
    if (res.status === 429) {
      const s = Number(res.headers.get('retry-after'));
      throw new AppError(Codes.RATE_LIMITED, 'rate limited by Spotify', {
        retryAfterMs: (Number.isFinite(s) && s > 0 ? s : 5) * 1000,
      });
    }
    if (res.status >= 500) throw new AppError(Codes.UPSTREAM, `Spotify HTTP ${res.status}`);
    return res;
  }
  throw new AppError(Codes.TOKEN_FAILED, 'token rejected twice');
}
