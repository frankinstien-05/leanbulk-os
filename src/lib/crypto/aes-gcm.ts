import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const KEY_VERSION = 'v1';
const IV_BYTES = 12;

function resolveMasterKey(): Buffer {
  const hex = process.env.APP_MASTER_KEY_256B;
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(
      'APP_MASTER_KEY_256B must be configured as a 64-character hex string (256-bit key).'
    );
  }
  return Buffer.from(hex, 'hex');
}

/**
 * Encrypts a UTF-8 plaintext string using AES-256-GCM with `userId` bound as
 * Additional Authenticated Data (AAD). Returns `v1:<ivHex>:<tagHex>:<ctHex>`.
 */
export function encryptField(plaintext: string, userId: string, keyOverride?: Buffer): string {
  const key = keyOverride ?? resolveMasterKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(userId, 'utf8'));

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${KEY_VERSION}:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts a `v1:<ivHex>:<tagHex>:<ctHex>` payload and verifies AAD (`userId`)
 * and GCM authentication tag. Throws on tampering or wrong userId.
 */
export function decryptField(payload: string, userId: string, keyOverride?: Buffer): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== KEY_VERSION) {
    throw new Error('Invalid encrypted field envelope format.');
  }
  const [, ivHex, tagHex, ctHex] = parts;
  const key = keyOverride ?? resolveMasterKey();
  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const ciphertext = Buffer.from(ctHex, 'hex');

  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(userId, 'utf8'));
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Safely encrypts optional text; returns null if input is empty/null.
 */
export function encryptOptionalField(
  plaintext: string | null | undefined,
  userId: string
): string | null {
  if (!plaintext || !plaintext.trim()) return null;
  return encryptField(plaintext, userId);
}

/**
 * Safely decrypts optional field; returns null if input is null/empty.
 */
export function decryptOptionalField(
  payload: string | null | undefined,
  userId: string
): string | null {
  if (!payload) return null;
  // Backward-compatible guard if legacy plaintext exists
  if (!payload.startsWith(`${KEY_VERSION}:`)) return payload;
  try {
    return decryptField(payload, userId);
  } catch {
    return null;
  }
}

/**
 * Derives a 32-byte key from a passphrase using scrypt (used for backup KDF).
 */
export function derivePassphraseKey(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
}
