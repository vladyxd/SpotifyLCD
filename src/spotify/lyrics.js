import { spotifyGet } from './api.js';

/** Lyrics stay in memory only, for the songs played this session. Nothing is written to disk. */
const cache = new Map();
const CACHE_LIMIT = 100;

/** Spotify sends colors as signed 32-bit ARGB integers. */
export function argbToCss(n) {
  if (typeof n !== 'number') return null;
  return `#${((n >>> 0) & 0xffffff).toString(16).padStart(6, '0')}`;
}

export function normalizeLyrics(body) {
  const l = body?.lyrics;
  if (!l || !Array.isArray(l.lines)) return { status: 'none' };
  const lines = l.lines
    .map((line) => ({ t: Number(line.startTimeMs) || 0, text: String(line.words ?? '').trim() }))
    .sort((a, b) => a.t - b.t);
  if (lines.length === 0) return { status: 'none' };
  return {
    status: 'ok',
    synced: l.syncType === 'LINE_SYNCED' || l.syncType === 'SYLLABLE_SYNCED',
    lines,
    provider: l.providerDisplayName ?? l.provider ?? null,
    colors: body.colors
      ? {
          background: argbToCss(body.colors.background),
          text: argbToCss(body.colors.text),
          highlight: argbToCss(body.colors.highlightText),
        }
      : null,
  };
}

/** Spotify's own lyrics for a track id: { status: 'ok' | 'none', ... }. */
export async function getLyrics(trackId) {
  if (cache.has(trackId)) return cache.get(trackId);

  const res = await spotifyGet(
    `https://spclient.wg.spotify.com/color-lyrics/v2/track/${encodeURIComponent(trackId)}?format=json&vocalRemoval=false&market=from_token`,
  );
  let result;
  if (res.status === 404) result = { status: 'none' };
  else if (!res.ok) throw new Error(`lyrics HTTP ${res.status}`);
  else result = normalizeLyrics(await res.json());

  cache.set(trackId, result);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return result;
}
