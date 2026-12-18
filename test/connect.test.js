import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { clusterToPlayback, decodePayload } from '../src/spotify/connect.js';
import { base62ToHex, pickImage } from '../src/spotify/metadata.js';

const cluster = (ps, extra = {}) => ({ active_device_id: 'dev1', player_state: ps, ...extra });

test('clusterToPlayback maps a playing track', () => {
  const p = clusterToPlayback(
    cluster({
      timestamp: '1000000',
      position_as_of_timestamp: '42000',
      duration: '134161',
      is_playing: true,
      is_paused: false,
      track: { uri: 'spotify:track:1a2B3c4D5e6F7g8H9i0J1k' },
    }),
    250, // Spotify's clock runs 250 ms ahead of ours
  );
  assert.deepEqual(p, {
    active: true,
    isPlaying: true,
    progressMs: 42000,
    sampledAt: 999750,
    track: { id: '1a2B3c4D5e6F7g8H9i0J1k', type: 'track', durationMs: 134161 },
  });
});

test('clusterToPlayback: paused counts as not playing', () => {
  const p = clusterToPlayback(
    cluster({ timestamp: '5', position_as_of_timestamp: '9', is_playing: true, is_paused: true, track: { uri: 'spotify:track:abc' } }),
  );
  assert.equal(p.isPlaying, false);
});

test('clusterToPlayback: nothing active', () => {
  assert.equal(clusterToPlayback({ player_state: { track: { uri: 'spotify:track:x' } } }, 0, 7).active, false);
  assert.equal(clusterToPlayback(cluster({})).active, false);
  assert.equal(clusterToPlayback(cluster({ track: { uri: 'spotify:local:a:b:c:1' } })).active, false);
  assert.equal(clusterToPlayback(null).active, false);
});

test('clusterToPlayback keeps episodes', () => {
  const p = clusterToPlayback(cluster({ timestamp: '1', track: { uri: 'spotify:episode:ep1' } }));
  assert.equal(p.track.type, 'episode');
});

test('decodePayload: object, base64 JSON and gzipped base64 JSON', () => {
  const obj = { cluster: { a: 1 }, update_reason: 'DEVICE_STATE_CHANGED' };
  assert.deepEqual(decodePayload(obj), obj);
  assert.deepEqual(decodePayload(Buffer.from(JSON.stringify(obj)).toString('base64')), obj);
  const gz = gzipSync(Buffer.from(JSON.stringify(obj))).toString('base64');
  assert.deepEqual(decodePayload(gz, { 'Transfer-Encoding': 'gzip' }), obj);
  assert.equal(decodePayload('not base64 json'), null);
  assert.equal(decodePayload(undefined), null);
});

test('base62ToHex', () => {
  assert.equal(base62ToHex('0000000000000000000000'), '0'.repeat(32));
  assert.equal(base62ToHex('0000000000000000000001'), `${'0'.repeat(31)}1`);
  assert.equal(base62ToHex('000000000000000000000z'), `${'0'.repeat(30)}23`);
  assert.equal(base62ToHex('0000000000000000000010'), `${'0'.repeat(30)}3e`);
  assert.equal(base62ToHex('1a2B3c4D5e6F7g8H9i0J1k').length, 32);
  assert.throws(() => base62ToHex('bad-id'));
});

test('pickImage takes the largest cover', () => {
  const url = pickImage([
    { size: 'DEFAULT', width: 300, file_id: 'a' },
    { size: 'LARGE', width: 640, file_id: 'b' },
    { size: 'SMALL', width: 64, file_id: 'c' },
  ]);
  assert.equal(url, 'https://i.scdn.co/image/b');
  assert.equal(pickImage([]), null);
});
