import { spotifyGet } from './api.js';

const B62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Spotify base-62 id (22 chars) -> 32-char hex "gid" used by spclient metadata. */
export function base62ToHex(id) {
  let n = 0n;
  for (const c of id) {
    const v = B62.indexOf(c);
    if (v < 0) throw new Error('invalid base62 id');
    n = n * 62n + BigInt(v);
  }
  return n.toString(16).padStart(32, '0');
}

const SIZE_RANK = { XLARGE: 4, LARGE: 3, DEFAULT: 2, SMALL: 1 };

/** Largest cover image, as an i.scdn.co URL. The Kraken Elite is 640×640. */
export function pickImage(images) {
  if (!Array.isArray(images) || images.length === 0) return null;
  const best = [...images].sort(
    (a, b) => (b.width ?? SIZE_RANK[b.size] ?? 0) - (a.width ?? SIZE_RANK[a.size] ?? 0),
  )[0];
  return best?.file_id ? `https://i.scdn.co/image/${best.file_id}` : null;
}

const cache = new Map();

/** Name, artists and cover for a track or episode id, via the web player's metadata endpoint. */
export async function getMediaInfo(type, id) {
  const key = `${type}:${id}`;
  if (cache.has(key)) return cache.get(key);

  const kind = type === 'episode' ? 'episode' : 'track';
  const res = await spotifyGet(
    `https://spclient.wg.spotify.com/metadata/4/${kind}/${base62ToHex(id)}?market=from_token`,
  );
  if (!res.ok) throw new Error(`metadata HTTP ${res.status}`);
  const m = await res.json();

  const info =
    kind === 'track'
      ? {
          name: m.name ?? '',
          artists: (m.artist ?? []).map((a) => a.name).join(', '),
          art: pickImage(m.album?.cover_group?.image),
        }
      : {
          name: m.name ?? '',
          artists: m.show?.name ?? '',
          art: pickImage(m.cover_image?.image ?? m.show?.cover_image?.image),
        };

  cache.set(key, info);
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return info;
}
