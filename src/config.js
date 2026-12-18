import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// .env wins over variables inherited from the shell: a PORT left over from
// another tool in the same terminal must not move this server.
const envFile = path.join(ROOT, '.env');
if (existsSync(envFile)) Object.assign(process.env, parseEnv(readFileSync(envFile, 'utf8')));

const int = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

export const config = {
  demo: process.argv.includes('--demo') || process.env.DEMO === '1',
  spDc: (process.env.SP_DC ?? '').trim(),
  // --port=NNNN on the command line beats .env, for running a second copy.
  port: int(process.argv.find((a) => a.startsWith('--port='))?.slice(7), int(process.env.PORT, 3200)),
  lyricsOffsetMs: int(process.env.LYRICS_OFFSET_MS, 0),
  secretsUrls: (process.env.SECRETS_URLS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  pinnedSecret:
    process.env.TOTP_VERSION && process.env.TOTP_CIPHER
      ? { version: process.env.TOTP_VERSION, cipher: process.env.TOTP_CIPHER }
      : null,
  cacheDir: path.join(ROOT, 'cache'),
  publicDir: path.join(ROOT, 'public'),
};

if (config.secretsUrls.length === 0) {
  config.secretsUrls = [
    'https://raw.githubusercontent.com/xyloflake/spot-secrets-go/refs/heads/main/secrets/secretDict.json',
    'https://cdn.jsdelivr.net/gh/xyloflake/spot-secrets-go@main/secrets/secretDict.json',
  ];
}

export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
