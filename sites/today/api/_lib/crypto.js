// The same scheme as the old platform's src/lib/crypto.ts: AES-256-GCM, v1.<iv>.<tag>.<ciphertext>.
const { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const config = require('./config');

function key() {
  const bytes = Buffer.from(config.encryptionKey(), 'base64');
  if (bytes.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be 32 bytes, base64');
  return bytes;
}

function encrypt(text) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return ['v1', ...[iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url'))].join('.');
}

function decrypt(payload) {
  const [version, iv, tag, data] = String(payload).split('.');
  if (version !== 'v1' || !iv || !tag || data === undefined) throw new Error('unreadable value');
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'), { authTagLength: 16 });
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}

/* A short-lived value kept in the person's own cookie. `kind` keeps one use from being passed off as another. */
const seal = (kind, value, seconds) => encrypt(JSON.stringify({ kind, value, until: Date.now() + seconds * 1000 }));
function unseal(kind, payload) {
  try {
    const sealed = JSON.parse(decrypt(payload));
    return sealed.kind === kind && sealed.until > Date.now() ? sealed.value : null;
  } catch { return null; }
}

const randomToken = () => randomBytes(32).toString('base64url');
const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');
/* For ids that are not random, such as a Google account id: without the key the hash can't be guessed back. */
const keyedHash = (kind, value) => createHmac('sha256', key()).update(`${kind}:${value}`).digest('hex');
const same = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

module.exports = { encrypt, decrypt, seal, unseal, randomToken, hashToken, keyedHash, same };
