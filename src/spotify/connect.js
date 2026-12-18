// Live playback state, the way the Spotify web player gets it: a WebSocket to
// Spotify's "dealer" plus a hidden Connect device registration. Spotify then
// pushes every play / pause / seek / skip as it happens. No polling of the
// public Web API, whose shared web-player quota is permanently exhausted.

import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { BROWSER_UA } from '../config.js';
import { AppError, Codes } from '../errors.js';
import { getToken, invalidateToken, tokenExpiresAt } from './token.js';

const DEALER = 'wss://dealer.spotify.com/';
const CONNECT_STATE = 'https://spclient.wg.spotify.com/connect-state/v1/devices/';
const PING_MS = 30_000;
const RESYNC_MS = 60_000;

/** Payloads are JSON objects, or base64 (optionally gzipped) JSON strings. */
export function decodePayload(payload, headers = {}) {
  if (payload && typeof payload === 'object') return payload;
  if (typeof payload !== 'string') return null;
  try {
    let buf = Buffer.from(payload, 'base64');
    if (/gzip/i.test(headers['Transfer-Encoding'] ?? '')) buf = gunzipSync(buf);
    return JSON.parse(buf.toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Connect cluster -> the server's playback sample. `clockOffsetMs` is Spotify's
 * clock minus ours; `sampledAt` is local time at which `progressMs` was true.
 */
export function clusterToPlayback(cluster, clockOffsetMs = 0, now = Date.now()) {
  const ps = cluster?.player_state;
  const [, type, id] = String(ps?.track?.uri ?? '').split(':');
  if (!cluster?.active_device_id || !id || (type !== 'track' && type !== 'episode')) {
    return { active: false, sampledAt: now };
  }
  const ts = Number(ps.timestamp);
  return {
    active: true,
    isPlaying: Boolean(ps.is_playing && !ps.is_paused),
    progressMs: Number(ps.position_as_of_timestamp) || 0,
    sampledAt: Number.isFinite(ts) && ts > 0 ? ts - clockOffsetMs : now,
    track: { id, type, durationMs: Number(ps.duration) || 0 },
  };
}

const RETRY_MS = {
  [Codes.NO_COOKIE]: 60_000,
  [Codes.COOKIE_INVALID]: 60_000,
  [Codes.SECRETS]: 30_000,
  [Codes.TOKEN_FAILED]: 30_000,
};

/**
 * Events: 'playback' (sample), 'ready', 'problem' (AppError).
 */
export class ConnectState extends EventEmitter {
  #ws = null;
  #token = null;
  #connId = null;
  #deviceId = `hobs_${randomBytes(18).toString('hex').slice(0, 35)}`;
  #clockOffsetMs = 0;
  #timers = [];
  #failures = 0;
  #stopped = false;

  start() {
    this.#stopped = false;
    void this.#connect();
  }

  stop() {
    this.#stopped = true;
    this.#clearTimers();
    this.#ws?.close();
    this.#ws = null;
  }

  /** Ask for the full state again (also proves the connection is alive). */
  resync() {
    if (this.#connId) void this.#register();
  }

  #clearTimers() {
    for (const t of this.#timers) clearTimeout(t), clearInterval(t);
    this.#timers = [];
  }

  #retryLater(err) {
    if (this.#stopped) return;
    this.#clearTimers();
    this.#failures++;
    const backoff = Math.min(30_000, 1000 * 2 ** Math.min(this.#failures, 5));
    const delay = err?.retryAfterMs ?? RETRY_MS[err?.code] ?? backoff;
    if (err) this.emit('problem', err);
    this.#timers.push(setTimeout(() => void this.#connect(), delay));
  }

  async #connect() {
    if (this.#stopped) return;
    this.#clearTimers();
    this.#connId = null;
    const old = this.#ws;
    this.#ws = null;
    old?.close();

    try {
      this.#token = await getToken();
    } catch (err) {
      return this.#retryLater(err instanceof AppError ? err : new AppError(Codes.UPSTREAM, err.message));
    }

    const ws = new WebSocket(`${DEALER}?access_token=${encodeURIComponent(this.#token)}`);
    this.#ws = ws;

    ws.addEventListener('message', (ev) => {
      if (this.#ws === ws) void this.#onMessage(ev.data);
    });
    ws.addEventListener('close', () => {
      if (this.#ws !== ws || this.#stopped) return;
      console.warn('[connect] connection closed, reconnecting');
      this.#retryLater(new AppError(Codes.UPSTREAM, 'Spotify connection closed'));
    });
    ws.addEventListener('error', () => {
      /* 'close' follows and handles the retry */
    });

    this.#timers.push(
      setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"ping"}');
      }, PING_MS),
    );
    // Reconnect with a fresh token shortly before this one expires.
    const renewIn = Math.max(5 * 60_000, tokenExpiresAt() - Date.now() - 90_000);
    this.#timers.push(setTimeout(() => void this.#connect(), renewIn));
  }

  async #onMessage(data) {
    let msg;
    try {
      msg = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString('utf8'));
    } catch {
      return;
    }
    if (msg.type === 'pong') return;

    const connId = msg.headers?.['Spotify-Connection-Id'];
    if (connId) {
      this.#connId = connId;
      if (await this.#register()) {
        this.#timers.push(setInterval(() => void this.#register(), RESYNC_MS));
      }
      return;
    }

    if (msg.type === 'message' && String(msg.uri).startsWith('hm://connect-state/v1/cluster')) {
      for (const p of msg.payloads ?? []) {
        const update = decodePayload(p, msg.headers);
        if (update?.cluster) this.emit('playback', clusterToPlayback(update.cluster, this.#clockOffsetMs));
      }
    }
  }

  /** Registers the hidden observer device; the response is the full cluster. */
  async #register() {
    const connId = this.#connId;
    let res;
    try {
      res = await fetch(CONNECT_STATE + this.#deviceId, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${this.#token}`,
          'X-Spotify-Connection-Id': connId,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'App-Platform': 'WebPlayer',
          'User-Agent': BROWSER_UA,
        },
        body: JSON.stringify({
          member_type: 'CONNECT_STATE',
          device: {
            device_info: {
              capabilities: { can_be_player: false, hidden: true, needs_full_player_state: true },
            },
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      this.#retryLater(new AppError(Codes.UPSTREAM, `connect-state: ${err.message}`));
      return false;
    }
    if (connId !== this.#connId) return false; // reconnected meanwhile

    if (res.status === 401) {
      invalidateToken();
      this.#retryLater(new AppError(Codes.TOKEN_FAILED, 'connect-state rejected the token'));
      return false;
    }
    if (res.status === 429) {
      const s = Number(res.headers.get('retry-after'));
      this.#retryLater(
        new AppError(Codes.RATE_LIMITED, 'rate limited by Spotify', {
          retryAfterMs: (Number.isFinite(s) && s > 0 ? s : 10) * 1000,
        }),
      );
      return false;
    }
    if (!res.ok) {
      this.#retryLater(new AppError(Codes.UPSTREAM, `connect-state HTTP ${res.status}`));
      return false;
    }

    let cluster = null;
    try {
      cluster = await res.json();
    } catch {
      /* 200 with an empty body: nothing to report */
    }
    if (cluster) {
      const serverNow = Number(cluster.server_timestamp_ms);
      if (Number.isFinite(serverNow) && serverNow > 0) this.#clockOffsetMs = serverNow - Date.now();
      this.emit('playback', clusterToPlayback(cluster, this.#clockOffsetMs));
    }
    if (this.#failures > 0 || !this.ready) console.log('[connect] live connection to Spotify established');
    this.#failures = 0;
    this.ready = true;
    this.emit('ready');
    return true;
  }
}
