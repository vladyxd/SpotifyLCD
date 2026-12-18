import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';
import { Codes } from './errors.js';
import { demoSource } from './demo.js';
import { ConnectState } from './spotify/connect.js';
import { getLyrics } from './spotify/lyrics.js';
import { getMediaInfo } from './spotify/metadata.js';

// ---------------------------------------------------------------- sources
// A source pushes playback samples; it doesn't get polled.

function spotifySource() {
  const live = new ConnectState();
  return {
    start({ onPlayback, onProblem, onReady }) {
      live.on('playback', onPlayback);
      live.on('problem', onProblem);
      live.on('ready', onReady);
      live.start();
    },
    stop: () => live.stop(),
    getLyrics,
    getInfo: getMediaInfo,
  };
}

function demo() {
  let timer = null;
  return {
    start({ onPlayback, onReady }) {
      onReady();
      const tick = async () => onPlayback(await demoSource.currentlyPlaying());
      void tick();
      timer = setInterval(tick, 1000);
    },
    stop: () => clearInterval(timer),
    getLyrics: demoSource.getLyrics,
    getInfo: async () => ({ name: '', artists: '', art: null }),
  };
}

const source = config.demo ? demo() : spotifySource();

// ---------------------------------------------------------------- state

let playback = null; // last sample from Spotify
let lyrics = { trackId: null, status: 'idle' };
let error = null; // { code, message } shown on the LCD
let lyricsAttemptAt = 0;

const clients = new Set();

function send(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
function broadcast(event, data) {
  for (const res of clients) send(res, event, data);
}

const playbackPayload = () => ({ ...(playback ?? { active: false }), serverNow: Date.now() });

function setError(next) {
  const same = (error?.code ?? null) === (next?.code ?? null);
  error = next;
  if (!same) {
    if (next) console.warn(`[state] ${next.code}: ${next.message}`);
    else console.log('[state] ok');
    broadcast('status', { error });
  }
}

// ---------------------------------------------------------------- lyrics

async function loadLyrics(trackId) {
  lyricsAttemptAt = Date.now();
  lyrics = { trackId, status: 'loading' };
  broadcast('lyrics', lyrics);
  try {
    const result = await source.getLyrics(trackId);
    if (playback?.track?.id !== trackId) return; // skipped meanwhile
    lyrics = { trackId, ...result };
    console.log(
      `[lyrics] ${result.status === 'ok' ? `${result.lines.length} lines${result.synced ? '' : ' (unsynced)'}` : 'none for this track'}`,
    );
  } catch (err) {
    if (playback?.track?.id !== trackId) return;
    lyrics = { trackId, status: 'error', code: err.code ?? Codes.UPSTREAM };
    console.warn(`[lyrics] ${err.message}`);
  }
  broadcast('lyrics', lyrics);
}

// ---------------------------------------------------------------- playback

let seq = 0;

async function onPlayback(p) {
  const mine = ++seq;
  if (p.active && p.track.name === undefined) {
    const known = playback?.active && playback.track.id === p.track.id ? playback.track : null;
    if (known) {
      p.track = { ...p.track, name: known.name, artists: known.artists, art: known.art };
    } else {
      let info = { name: '', artists: '', art: null };
      try {
        info = await source.getInfo(p.track.type, p.track.id);
      } catch (err) {
        console.warn(`[metadata] ${err.message}`);
      }
      if (mine !== seq) return; // a newer update arrived while we waited
      p.track = { ...p.track, ...info };
    }
  }

  const prevId = playback?.active ? playback.track.id : null;
  playback = p;
  setError(null);
  broadcast('playback', playbackPayload());

  const id = p.active ? p.track.id : null;
  if (id !== prevId && id) {
    console.log(`[track] ${p.track.name || p.track.id}${p.track.artists ? ` \u2014 ${p.track.artists}` : ''}`);
  }
  if (id && p.track.type === 'track') {
    const retry = lyrics.status === 'error' && Date.now() - lyricsAttemptAt > 30_000;
    if (id !== prevId || lyrics.trackId !== id || retry) void loadLyrics(id);
  } else if (lyrics.trackId !== id) {
    lyrics = { trackId: id, status: id ? 'none' : 'idle' };
    broadcast('lyrics', lyrics);
  }
}

function startSource() {
  source.start({
    onPlayback: (p) => void onPlayback(p),
    onProblem: (e) => setError({ code: e.code, message: e.message }),
    onReady: () => setError(null),
  });
}

// ---------------------------------------------------------------- http

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

const CSP = [
  "default-src 'self'",
  "img-src 'self' https://i.scdn.co data:",
  "connect-src 'self'",
  "style-src 'self'",
  "script-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const allowedHosts = new Set([`127.0.0.1:${config.port}`, `localhost:${config.port}`]);

const server = http.createServer(async (req, res) => {
  // Refuse other Host headers so a web page can't reach this server via DNS rebinding.
  if (!allowedHosts.has(req.headers.host ?? '')) {
    res.writeHead(421).end();
    return;
  }
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);

  if (req.method !== 'GET') {
    res.writeHead(405).end();
    return;
  }

  if (url.pathname === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write('retry: 2000\n\n');
    send(res, 'hello', { offsetMs: config.lyricsOffsetMs, demo: config.demo });
    send(res, 'status', { error });
    send(res, 'playback', playbackPayload());
    send(res, 'lyrics', lyrics);
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
    });
    return;
  }

  if (url.pathname === '/api/state') {
    const { lines, ...lyricsMeta } = lyrics;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(
      JSON.stringify(
        { error, playback: playbackPayload(), lyrics: { ...lyricsMeta, lineCount: lines?.length ?? 0 } },
        null,
        2,
      ),
    );
    return;
  }

  const file = STATIC[url.pathname];
  if (!file) {
    res.writeHead(404).end('not found');
    return;
  }
  try {
    const body = await readFile(path.join(config.publicDir, file[0]));
    res.writeHead(200, {
      'Content-Type': file[1],
      'Cache-Control': 'no-cache',
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(body);
  } catch {
    res.writeHead(500).end();
  }
});

server.on('error', (err) => {
  console.error(
    err.code === 'EADDRINUSE'
      ? `Port ${config.port} is in use. If SpotifyLCD isn't already running, another program has it: ` +
          `run  Get-NetTCPConnection -LocalPort ${config.port}  to see which, or set PORT in .env.`
      : err,
  );
  process.exit(1);
});

server.listen(config.port, '127.0.0.1', () => {
  console.log(`SpotifyLCD${config.demo ? ' (demo)' : ''} on http://127.0.0.1:${config.port}`);
  if (!config.demo && !config.spDc) console.warn('SP_DC is not set: copy .env.example to .env and fill it in.');
  startSource();
});

function shutdown() {
  source.stop();
  for (const res of clients) res.end();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
