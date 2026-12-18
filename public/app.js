// LCD page. Gets playback samples and lyrics from the local server over
// Server-Sent Events, extrapolates the song position between samples, and
// shows the line being sung.
//
// URL options:  ?kraken=1 (added by CAM: fill the screen)  ?size=640 (preview size)
//               ?offset=250 (extra ms delay for lyrics)    ?meta=0 (hide track label)

const params = new URLSearchParams(location.search);
const inCam = params.has('kraken');
const urlOffset = Number(params.get('offset')) || 0;
const showMeta = params.get('meta') !== '0';

const $ = (id) => document.getElementById(id);
const screen = $('screen');
const els = {
  bg: $('bg'),
  ring: $('ring'),
  prev: $('prev'),
  current: $('current'),
  next: $('next'),
  meta: $('meta'),
  art: $('art'),
  infoTitle: $('infoTitle'),
  infoArtist: $('infoArtist'),
  infoNote: $('infoNote'),
  msgTitle: $('msgTitle'),
  msgBody: $('msgBody'),
};

// ------------------------------------------------------------ sizing

function size() {
  const s = inCam
    ? Math.min(innerWidth, innerHeight)
    : Math.min(Number(params.get('size')) || 640, innerWidth - 40, innerHeight - 40);
  document.documentElement.style.setProperty('--s', `${s}px`);
  lastRendered = null; // refit text
}
if (!inCam) document.body.classList.add('preview');
addEventListener('resize', size);

// ------------------------------------------------------------ state

let serverOffsetMs = 0;
let sample = null; // { progressMs, at, isPlaying, track, active }
let lyrics = { status: 'idle' };
let error = null;
let connected = false;
let lastRendered = null;

const HARD_ERRORS = {
  NO_COOKIE: ['Spotify not set up', 'Put your sp_dc cookie in SpotifyLCD\u2019s .env file, then restart it.'],
  COOKIE_INVALID: ['Spotify sign-in expired', 'Copy a fresh sp_dc cookie into .env and restart.'],
  SECRETS: ['Can\u2019t sign in to Spotify', 'The web-player secret feed is unreachable. Retrying\u2026'],
  TOKEN_FAILED: ['Spotify refused sign-in', 'It may have changed its web player. Retrying\u2026'],
};

/** Song position in ms right now, extrapolated from the last sample. */
function position() {
  if (!sample?.active) return 0;
  const elapsed = sample.isPlaying ? Date.now() - sample.at : 0;
  return Math.min(sample.progressMs + elapsed, sample.track.durationMs || Infinity);
}

/** Index of the line being sung at `ms`, or -1 before the first line. */
function lineIndex(lines, ms) {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= ms) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

// ------------------------------------------------------------ rendering

function setMode(mode) {
  if (screen.dataset.mode !== mode) screen.dataset.mode = mode;
}

function showMessage(title, body = '') {
  setMode('message');
  els.msgTitle.textContent = title;
  els.msgBody.textContent = body;
}

function setText(el, text, gap) {
  el.textContent = gap ? '\u2022 \u2022 \u2022' : text;
  el.classList.toggle('gap', gap);
}

/** Shrink the current line until it fits its box. */
function fitCurrent() {
  const el = els.current;
  const s = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s'));
  let px = s * 0.09;
  const min = s * 0.045;
  const maxH = s * 0.34;
  el.style.fontSize = `${px}px`;
  while (el.scrollHeight > maxH && px > min) {
    px -= 1;
    el.style.fontSize = `${px}px`;
  }
}

function applyTrackLook(track, colors) {
  const art = track?.art ?? null;
  if (els.bg.dataset.art !== (art ?? '')) {
    els.bg.dataset.art = art ?? '';
    els.bg.style.backgroundImage = art ? `url("${art}")` : 'none';
    els.bg.classList.toggle('on', Boolean(art));
  }
  const root = document.documentElement.style;
  root.setProperty('--bg', colors?.background ?? '#121212');
  root.setProperty('--fg', colors?.highlight ?? '#ffffff');
  root.setProperty('--dim', colors?.text ? `${colors.text}` : 'rgba(255,255,255,0.45)');
}

function renderInfo(track, note) {
  setMode('info');
  if (track.art) {
    els.art.src = track.art;
    els.art.hidden = false;
  } else els.art.hidden = true;
  els.infoTitle.textContent = track.name;
  els.infoArtist.textContent = track.artists;
  els.infoNote.textContent = note;
}

function renderLyrics(pos) {
  const { lines, synced } = lyrics;
  let idx;
  if (synced) idx = lineIndex(lines, pos - lyrics.offsetMs);
  else {
    // Unsynced: page through evenly over the song.
    const d = sample.track.durationMs || 1;
    idx = Math.min(lines.length - 1, Math.floor((pos / d) * lines.length));
  }

  const key = `${sample.track.id}:${idx}`;
  if (key === lastRendered) return;
  lastRendered = key;

  setMode('lyrics');
  const cur = lines[idx];
  const prev = lines[idx - 1];
  const next = lines[idx + 1];

  setText(els.prev, prev?.text ?? '', prev ? !prev.text : false);
  // Before the first line (intro) show a gap marker; empty lines are instrumental breaks.
  setText(els.current, cur?.text ?? '', !cur || !cur.text);
  setText(els.next, next?.text ?? '', next ? !next.text : false);

  els.current.classList.remove('enter');
  void els.current.offsetWidth; // restart the animation
  els.current.classList.add('enter');
  fitCurrent();

  els.meta.textContent = `${sample.track.name} \u00b7 ${sample.track.artists}`;
  els.meta.classList.toggle('on', showMeta);
}

function frame() {
  requestAnimationFrame(frame);

  if (!connected) return showMessage('SpotifyLCD isn\u2019t running', 'Start it on this PC: npm start');
  if (error && HARD_ERRORS[error.code]) {
    lastRendered = null;
    return showMessage(...HARD_ERRORS[error.code]);
  }
  if (!sample) return showMessage('Connecting\u2026');
  if (!sample.active) {
    lastRendered = null;
    applyTrackLook(null, null);
    return showMessage('Nothing playing', 'Play something on Spotify.');
  }

  const pos = position();
  const d = sample.track.durationMs;
  els.ring.style.strokeDashoffset = String(d ? 1 - Math.min(1, pos / d) : 1);
  screen.classList.toggle('paused', !sample.isPlaying);

  const forThisTrack = lyrics.trackId === sample.track.id;
  if (forThisTrack && lyrics.status === 'ok') {
    applyTrackLook(sample.track, lyrics.colors);
    renderLyrics(pos);
    return;
  }

  lastRendered = null;
  applyTrackLook(sample.track, null);
  const note =
    sample.track.type === 'episode'
      ? 'Podcast'
      : !forThisTrack || lyrics.status === 'loading'
        ? 'Loading lyrics\u2026'
        : lyrics.status === 'error'
          ? 'Couldn\u2019t load lyrics'
          : 'No lyrics for this song';
  renderInfo(sample.track, note);
}

// ------------------------------------------------------------ server events

let configOffset = 0;

function connect() {
  const es = new EventSource('/events');
  es.addEventListener('open', () => (connected = true));
  es.addEventListener('error', () => {
    connected = false; // EventSource reconnects on its own ("retry: 2000")
  });
  es.addEventListener('hello', (e) => {
    configOffset = JSON.parse(e.data).offsetMs || 0;
  });
  es.addEventListener('status', (e) => {
    error = JSON.parse(e.data).error;
  });
  es.addEventListener('playback', (e) => {
    const p = JSON.parse(e.data);
    // Server and page usually share a clock, but don't rely on it.
    serverOffsetMs = p.serverNow - Date.now();
    sample = p.active
      ? {
          active: true,
          isPlaying: p.isPlaying,
          progressMs: p.progressMs,
          at: p.sampledAt - serverOffsetMs,
          track: p.track,
        }
      : { active: false };
  });
  es.addEventListener('lyrics', (e) => {
    lyrics = JSON.parse(e.data);
    lyrics.offsetMs = configOffset + urlOffset;
    lastRendered = null;
  });
}

size();
connect();
requestAnimationFrame(frame);
