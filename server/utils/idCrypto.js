import crypto from 'node:crypto';

// Unambiguous uppercase alphanumeric set (removes 0, O, 1, I, L)
const ID_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const RANDOM_LENGTH = 10;

const TYPE_PREFIX = {
  participant: 'P',
  admin: 'ADM',
  super_admin: 'SA',
};

/**
 * Strip whitespace and uppercase any user-entered Access ID before hashing.
 */
export function normalizeAccessId(raw) {
  if (typeof raw !== 'string') return '';
  let compact = raw.replace(/\s+/g, '').toUpperCase();
  // Normalize optional missing hyphen after EGS/<TYPE><2DIGITS>
  const match = compact.match(/^EGS\/(P|ADM|SA)(\d{2})-?([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10,})$/);
  if (match) {
    return `EGS/${match[1]}${match[2]}-${match[3]}`;
  }
  return compact;
}

export function normalizeBatchRoom(rawRoom = '01') {
  const digits = String(rawRoom || '01').replace(/\D/g, '');
  if (!digits) return '01';
  return digits.slice(-2).padStart(2, '0');
}

/**
 * Cryptographically random ID generator in format: EGS/<TYPE><ROOM>-<RANDOM>
 */
export function generateFormattedId(accountType = 'participant', batchRoom = '01') {
  const prefix = TYPE_PREFIX[accountType] || 'P';
  const room = normalizeBatchRoom(batchRoom);
  const bytes = crypto.randomBytes(RANDOM_LENGTH * 2);
  let randomPart = '';
  for (let i = 0; i < RANDOM_LENGTH; i++) {
    const idx = bytes[i] % ID_ALPHABET.length;
    randomPart += ID_ALPHABET[idx];
  }
  return `EGS/${prefix}${room}-${randomPart}`;
}

export function getPepper() {
  return (
    process.env.ID_HASH_PEPPER?.trim() ||
    process.env.SESSION_SIGNING_SECRET?.trim() ||
    'dev-ephemeral-pepper-set-env-in-prod'
  );
}

export function getSessionSecret() {
  return (
    process.env.SESSION_SIGNING_SECRET?.trim() ||
    process.env.ID_HASH_PEPPER?.trim() ||
    'dev-ephemeral-session-secret-set-env-in-prod'
  );
}

/**
 * One-way keyed SHA-256 hash stored in credentials.code_hash (never plaintext).
 */
export function hashAccessId(rawId) {
  const normalized = normalizeAccessId(rawId);
  return crypto
    .createHmac('sha256', getPepper())
    .update(normalized)
    .digest('hex');
}

export function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Signed compact session token (HMAC-SHA256) bound to sessionId, credId, and accountType.
 */
export function signSessionToken({ sessionId, credId, accountType, ttlMinutes }) {
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = ttlMinutes ? nowSec + ttlMinutes * 60 : nowSec + 12 * 3600;
  const payload = Buffer.from(
    JSON.stringify({ sid: sessionId, cid: credId, role: accountType, iat: nowSec, exp: expSec })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');
  if (!timingSafeEquals(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || !parsed.sid || !parsed.cid || !parsed.role) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.exp && parsed.exp < nowSec) return null;
    return parsed;
  } catch {
    return null;
  }
}
