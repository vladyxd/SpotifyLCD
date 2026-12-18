import { createHmac } from 'node:crypto';

/** RFC 6238 TOTP (HMAC-SHA1). `secret` is the raw key bytes. */
export function totp(secret, timeMs, { period = 30, digits = 6 } = {}) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(timeMs / 1000 / period)));
  const h = createHmac('sha1', secret).update(counter).digest();
  const off = h[h.length - 1] & 0x0f;
  const bin =
    ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/**
 * The web player ships its secret as an array of numbers. Each is XOR'd with
 * ((i % 33) + 9); the results are joined as decimal text, and the UTF-8 bytes
 * of that text are the TOTP key.
 */
export function decodeCipher(cipher) {
  return Buffer.from(cipher.map((c, i) => c ^ ((i % 33) + 9)).join(''), 'utf8');
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Decode(text) {
  const clean = text.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error('invalid base32');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
