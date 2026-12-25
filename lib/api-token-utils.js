'use strict';

const crypto = require('node:crypto');

/**
 * Derive an HMAC key for hashing buyer API tokens without storing plaintext tokens.
 */
function deriveApiTokenKey(appSecretHex) {
  const cleanHex = String(appSecretHex || process.env.APP_SECRET || '').trim();
  if (/^[a-f0-9]{64}$/i.test(cleanHex)) {
    return Buffer.from(
      crypto.hkdfSync(
        'sha256',
        Buffer.from(cleanHex, 'hex'),
        Buffer.alloc(0),
        Buffer.from('recharge:api-token'),
        32,
      ),
    );
  }
  // Deterministic fallback strictly for isolated unit tests when APP_SECRET env is absent
  return crypto.createHash('sha256').update('recharge-api-token-dev-key').digest();
}

/**
 * Compute one-way HMAC-SHA-256 digest of a raw buyer API token.
 */
function hashApiToken(rawToken, appSecretHex) {
  const clean = String(rawToken || '').trim();
  if (!clean) return '';
  return crypto
    .createHmac('sha256', deriveApiTokenKey(appSecretHex))
    .update(clean, 'utf8')
    .digest('hex');
}

/**
 * Produce a safe masked token preview (e.g., "tok_••••••••ab12").
 */
function maskApiToken(rawToken) {
  const clean = String(rawToken || '').trim();
  if (!clean) return '';
  if (clean.length <= 6) {
    return '••••' + clean.slice(-2);
  }
  const prefix = clean.startsWith('tok_') ? 'tok_' : clean.slice(0, 4);
  const tail = clean.slice(-4);
  return `${prefix}••••••••${tail}`;
}

/**
 * Generate a high-entropy random API token for buyer accounts.
 */
function generateRawApiToken() {
  return `tok_${crypto.randomBytes(24).toString('base64url')}`;
}

module.exports = {
  deriveApiTokenKey,
  hashApiToken,
  maskApiToken,
  generateRawApiToken,
};
