import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { AppError, Codes } from '../errors.js';
import { base32Decode, decodeCipher } from './totp.js';

const CACHE_FILE = path.join(config.cacheDir, 'totp-secret.json');
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** @type {{ version: string, key: Buffer, fetchedAt: number } | null} */
let current = null;

/** Accepts the feed shapes seen in the wild; returns { version, key } for the newest version. */
export function parseSecrets(payload) {
  // { "61": [44, 55, ...], "60": [...] }
  if (payload && !Array.isArray(payload) && typeof payload === 'object' && !('secret' in payload)) {
    const versions = Object.keys(payload).filter((k) => /^\d+$/.test(k) && Array.isArray(payload[k]));
    if (versions.length) {
      const v = versions.sort((a, b) => Number(b) - Number(a))[0];
      return { version: v, key: decodeCipher(payload[v]) };
    }
  }
  // { "version": 61, "secret": "BASE32..." }
  if (payload && typeof payload === 'object' && 'secret' in payload && 'version' in payload) {
    return { version: String(payload.version), key: base32Decode(String(payload.secret)) };
  }
  // [{ "version": 61, "secret": ",7/*F..." }]  (plain string = cipher characters)
  if (Array.isArray(payload) && payload.length) {
    const best = [...payload].sort((a, b) => Number(b.version) - Number(a.version))[0];
    const cipher = [...Buffer.from(String(best.secret), 'utf8')];
    return { version: String(best.version), key: decodeCipher(cipher) };
  }
  throw new Error('unrecognized secrets format');
}

async function fromFeeds() {
  let lastErr;
  for (const url of config.secretsUrls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseSecrets(await res.json());
    } catch (err) {
      lastErr = err;
      console.warn(`[secrets] ${new URL(url).host}: ${err.message}`);
    }
  }
  throw new AppError(Codes.SECRETS, `no secrets feed answered (${lastErr?.message ?? 'none configured'})`);
}

async function readCache() {
  try {
    const raw = JSON.parse(await readFile(CACHE_FILE, 'utf8'));
    if (Date.now() - raw.fetchedAt > MAX_AGE_MS) return null;
    return { version: raw.version, key: Buffer.from(raw.key, 'base64'), fetchedAt: raw.fetchedAt };
  } catch {
    return null;
  }
}

async function writeCache(s) {
  await mkdir(config.cacheDir, { recursive: true });
  await writeFile(
    CACHE_FILE,
    JSON.stringify({ version: s.version, key: s.key.toString('base64'), fetchedAt: s.fetchedAt }),
  );
}

/** Current secret. `force` skips caches (used when Spotify says the version expired). */
export async function getSecret({ force = false } = {}) {
  if (config.pinnedSecret) {
    const cipher = JSON.parse(config.pinnedSecret.cipher);
    return { version: String(config.pinnedSecret.version), key: decodeCipher(cipher) };
  }
  if (!force && current && Date.now() - current.fetchedAt < MAX_AGE_MS) return current;
  if (!force) {
    const cached = await readCache();
    if (cached) return (current = cached);
  }
  const fresh = { ...(await fromFeeds()), fetchedAt: Date.now() };
  if (current && fresh.version !== current.version) {
    console.log(`[secrets] TOTP secret version ${current.version} -> ${fresh.version}`);
  }
  current = fresh;
  await writeCache(fresh).catch(() => {});
  return fresh;
}
