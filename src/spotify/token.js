import { BROWSER_UA, config } from '../config.js';
import { AppError, Codes } from '../errors.js';
import { getSecret } from './secrets.js';
import { totp } from './totp.js';

const WEB_HEADERS = {
  'User-Agent': BROWSER_UA,
  Accept: 'application/json',
  'Accept-Language': 'en-US,en;q=0.9',
  'App-Platform': 'WebPlayer',
  Origin: 'https://open.spotify.com',
  Referer: 'https://open.spotify.com/',
};

/** @type {{ token: string, expiresAt: number } | null} */
let cached = null;
/** @type {Promise<string> | null} */
let inflight = null;

async function serverTimeMs() {
  try {
    const res = await fetch('https://open.spotify.com/api/server-time', {
      headers: WEB_HEADERS,
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const { serverTime } = await res.json();
      if (Number.isFinite(serverTime)) return serverTime * 1000;
    }
  } catch {
    /* fall back to the local clock */
  }
  return Date.now();
}

async function requestToken(forceSecret) {
  const secret = await getSecret({ force: forceSecret });
  const serverMs = await serverTimeMs();
  const params = new URLSearchParams({
    reason: 'init',
    productType: 'web-player',
    totp: totp(secret.key, Date.now()),
    totpServer: totp(secret.key, serverMs),
    totpVer: secret.version,
  });
  const res = await fetch(`https://open.spotify.com/api/token?${params}`, {
    headers: { ...WEB_HEADERS, Cookie: `sp_dc=${config.spDc}` },
    signal: AbortSignal.timeout(10000),
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error page */
  }
  return { status: res.status, body };
}

async function mint() {
  if (!config.spDc) throw new AppError(Codes.NO_COOKIE, 'SP_DC is not set in .env');

  let { status, body } = await requestToken(false);
  // A rotated secret shows up as 400, or 200 with totpVerExpired. Refresh once.
  if (status === 400 || (status === 200 && body?.totpVerExpired)) {
    console.log('[token] TOTP rejected, refreshing secret');
    ({ status, body } = await requestToken(true));
  }

  if (status === 401 || status === 403 || (status === 200 && body?.isAnonymous)) {
    throw new AppError(Codes.COOKIE_INVALID, 'Spotify did not accept the sp_dc cookie');
  }
  if (status !== 200 || !body?.accessToken) {
    const why = body?.totpVerExpired ? 'TOTP secret still expired' : `HTTP ${status}`;
    throw new AppError(Codes.TOKEN_FAILED, `token request failed: ${why}`);
  }

  const exp = Number(body.accessTokenExpirationTimestampMs);
  cached = {
    token: body.accessToken,
    expiresAt: Number.isFinite(exp) && exp > Date.now() ? exp : Date.now() + 30 * 60 * 1000,
  };
  console.log(`[token] new web-player token, valid ${Math.round((cached.expiresAt - Date.now()) / 60000)} min`);
  return cached.token;
}

/** Web-player access token, refreshed a minute before it expires. Never logged. */
export async function getToken() {
  if (cached && cached.expiresAt - Date.now() > 60_000) return cached.token;
  inflight ??= mint().finally(() => (inflight = null));
  return inflight;
}

export function invalidateToken() {
  cached = null;
}

/** When the current token expires (ms epoch), or 0 if there is none. */
export function tokenExpiresAt() {
  return cached?.expiresAt ?? 0;
}
