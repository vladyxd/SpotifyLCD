import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base32Decode, decodeCipher, totp } from '../src/spotify/totp.js';
import { parseSecrets } from '../src/spotify/secrets.js';
import { argbToCss, normalizeLyrics } from '../src/spotify/lyrics.js';

test('totp matches RFC 6238 SHA1 vectors (last 6 digits)', () => {
  const key = Buffer.from('12345678901234567890');
  // RFC 6238 Appendix B, 8-digit codes truncated to 6 digits
  assert.equal(totp(key, 59_000), '287082');
  assert.equal(totp(key, 1111111109_000), '081804');
  assert.equal(totp(key, 1234567890_000), '005924');
  assert.equal(totp(key, 2000000000_000), '279037');
});

test('decodeCipher XORs with (i % 33) + 9 and joins as decimal text', () => {
  // 9^9=0, 10^1=11, 11^2=9  -> "0119"
  assert.equal(decodeCipher([9, 1, 2]).toString(), '0119');
  // index 33 wraps back to 9
  const cipher = Array.from({ length: 34 }, (_, i) => (i % 33) + 9);
  assert.equal(decodeCipher(cipher).toString(), '0'.repeat(34));
});

test('base32Decode round-trips RFC 4648 examples', () => {
  assert.equal(base32Decode('MZXW6YTBOI').toString(), 'foobar');
  assert.equal(base32Decode('mzxw6ytboi======').toString(), 'foobar');
});

test('parseSecrets picks the newest numeric version from a secretDict', () => {
  const s = parseSecrets({ 9: [9, 1], 10: [9, 1, 2], note: 'x' });
  assert.equal(s.version, '10');
  assert.equal(s.key.toString(), '0119');
});

test('parseSecrets accepts { version, secret: base32 }', () => {
  const s = parseSecrets({ version: 7, secret: 'MZXW6YTBOI' });
  assert.deepEqual([s.version, s.key.toString()], ['7', 'foobar']);
});

test('parseSecrets accepts [{ version, secret: string }]', () => {
  const s = parseSecrets([
    { version: 3, secret: '\t' },
    { version: 4, secret: '\t\u0001' },
  ]);
  assert.equal(s.version, '4');
  assert.equal(s.key.toString(), '011');
});

test('parseSecrets rejects junk', () => {
  assert.throws(() => parseSecrets('nope'));
  assert.throws(() => parseSecrets({}));
});

test('argbToCss drops alpha and handles negative ints', () => {
  assert.equal(argbToCss(-16777216), '#000000'); // 0xFF000000
  assert.equal(argbToCss(-1), '#ffffff');
  assert.equal(argbToCss(-11184811), '#555555');
  assert.equal(argbToCss(undefined), null);
});

test('normalizeLyrics maps the color-lyrics shape', () => {
  const out = normalizeLyrics({
    lyrics: {
      syncType: 'LINE_SYNCED',
      lines: [
        { startTimeMs: '2000', words: 'second', syllables: [], endTimeMs: '0' },
        { startTimeMs: '500', words: ' first ', syllables: [], endTimeMs: '0' },
        { startTimeMs: '4000', words: '♪', syllables: [], endTimeMs: '0' },
      ],
      providerDisplayName: 'Musixmatch',
    },
    colors: { background: -11184811, text: -16777216, highlightText: -1 },
  });
  assert.equal(out.status, 'ok');
  assert.equal(out.synced, true);
  assert.deepEqual(out.lines.map((l) => [l.t, l.text]), [
    [500, 'first'],
    [2000, 'second'],
    [4000, '♪'],
  ]);
  assert.deepEqual(out.colors, { background: '#555555', text: '#000000', highlight: '#ffffff' });
});

test('normalizeLyrics: unsynced and empty', () => {
  assert.equal(normalizeLyrics({ lyrics: { syncType: 'UNSYNCED', lines: [{ words: 'a' }] } }).synced, false);
  assert.equal(normalizeLyrics({ lyrics: { lines: [] } }).status, 'none');
  assert.equal(normalizeLyrics(null).status, 'none');
});
