/**
 * Offline stand-in for Spotify, for testing the page without a cookie.
 * The lines are original placeholder text, not real song lyrics.
 */
const LINES = [
  'Demo mode — no Spotify needed',
  'Each line lights up on time',
  'The ring around the edge is the song',
  'Pause, seek and skip come from Spotify',
  'When you run it for real',
  '',
  'Instrumental gaps show a quiet dot',
  'Long lines shrink until they fit the circle, even this rather long one',
  'Next comes a track with no lyrics',
];

const TRACKS = [
  {
    track: {
      id: 'demo-synced',
      type: 'track',
      name: 'Demo Track',
      artists: 'SpotifyLCD',
      durationMs: 40_000,
      art: null,
    },
    lyrics: {
      status: 'ok',
      synced: true,
      lines: LINES.map((text, i) => ({ t: 1500 + i * 4200, text })),
      provider: 'Demo',
      colors: { background: '#3b2f6b', text: '#9a8fd1', highlight: '#ffffff' },
    },
  },
  {
    track: {
      id: 'demo-none',
      type: 'track',
      name: 'Untitled Instrumental',
      artists: 'SpotifyLCD',
      durationMs: 12_000,
      art: null,
    },
    lyrics: { status: 'none' },
  },
];

const started = Date.now();
const cycle = TRACKS.reduce((s, t) => s + t.track.durationMs, 0);

export const demoSource = {
  async currentlyPlaying() {
    let pos = (Date.now() - started) % cycle;
    for (const t of TRACKS) {
      if (pos < t.track.durationMs) {
        return { active: true, sampledAt: Date.now(), isPlaying: true, progressMs: pos, track: t.track };
      }
      pos -= t.track.durationMs;
    }
    return { active: false, sampledAt: Date.now() };
  },
  async getLyrics(id) {
    return TRACKS.find((t) => t.track.id === id)?.lyrics ?? { status: 'none' };
  },
};
