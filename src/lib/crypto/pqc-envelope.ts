import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';

export interface PqcBackupEnvelope {
  version: 'lbos-pqc-v1';
  kem: 'ML-KEM-768';
  kdf: 'scrypt-256';
  createdAt: string;
  saltB64: string;
  kemCipherTextB64: string;
  ivB64: string;
  tagB64: string;
  ciphertextB64: string;
  /** Included only when user did not provide an external ML-KEM-768 public key */
  publicKeyB64: string;
  wrappedSecretKeyB64?: string;
}

const AAD = Buffer.from('leanbulk-os-pqc-v1', 'utf8');

function derivePassphraseKey(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
}

function combineHybridKey(pqSecret: Uint8Array, passphraseKey: Buffer): Buffer {
  return createHash('sha256')
    .update(Buffer.from(pqSecret))
    .update(passphraseKey)
    .digest();
}

export function generatePqcKeypair() {
  const { publicKey, secretKey } = ml_kem768.keygen();
  return {
    publicKeyB64: Buffer.from(publicKey).toString('base64'),
    secretKeyB64: Buffer.from(secretKey).toString('base64'),
  };
}

/**
 * Wraps an arbitrary JSON-serializable backup payload in a hybrid
 * Post-Quantum (ML-KEM-768) + Passphrase (scrypt) + AES-256-GCM envelope.
 */
export function wrapBackupPqc(
  payload: unknown,
  passphrase: string,
  recipientPublicKeyB64?: string
): PqcBackupEnvelope {
  if (!passphrase || passphrase.length < 8) {
    throw new Error('Passphrase must be at least 8 characters.');
  }

  const salt = randomBytes(16);
  const passphraseKey = derivePassphraseKey(passphrase, salt);

  let publicKeyBytes: Uint8Array;
  let wrappedSecretKeyB64: string | undefined;

  if (recipientPublicKeyB64) {
    publicKeyBytes = new Uint8Array(Buffer.from(recipientPublicKeyB64, 'base64'));
  } else {
    const kp = ml_kem768.keygen();
    publicKeyBytes = kp.publicKey;
    // Wrap the ephemeral ML-KEM secret key under the passphrase key so a single passphrase can still restore
    const skIv = randomBytes(12);
    const skCipher = createCipheriv('aes-256-gcm', passphraseKey, skIv);
    skCipher.setAAD(AAD);
    const skEnc = Buffer.concat([skCipher.update(Buffer.from(kp.secretKey)), skCipher.final()]);
    const skTag = skCipher.getAuthTag();
    wrappedSecretKeyB64 = Buffer.concat([skIv, skTag, skEnc]).toString('base64');
  }

  const { cipherText, sharedSecret } = ml_kem768.encapsulate(publicKeyBytes);
  const hybridKey = combineHybridKey(sharedSecret, passphraseKey);

  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', hybridKey, iv);
  cipher.setAAD(AAD);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    version: 'lbos-pqc-v1',
    kem: 'ML-KEM-768',
    kdf: 'scrypt-256',
    createdAt: new Date().toISOString(),
    saltB64: salt.toString('base64'),
    kemCipherTextB64: Buffer.from(cipherText).toString('base64'),
    ivB64: iv.toString('base64'),
    tagB64: tag.toString('base64'),
    ciphertextB64: encrypted.toString('base64'),
    publicKeyB64: Buffer.from(publicKeyBytes).toString('base64'),
    ...(wrappedSecretKeyB64 ? { wrappedSecretKeyB64 } : {}),
  };
}

/**
 * Unwraps a `.lbos.enc` hybrid PQC backup envelope.
 */
export function unwrapBackupPqc<T = unknown>(
  envelope: PqcBackupEnvelope,
  passphrase: string,
  secretKeyB64?: string
): T {
  if (envelope.version !== 'lbos-pqc-v1' || envelope.kem !== 'ML-KEM-768') {
    throw new Error('Unsupported backup envelope version.');
  }

  const salt = Buffer.from(envelope.saltB64, 'base64');
  const passphraseKey = derivePassphraseKey(passphrase, salt);

  let secretKeyBytes: Uint8Array;
  if (secretKeyB64) {
    secretKeyBytes = new Uint8Array(Buffer.from(secretKeyB64, 'base64'));
  } else if (envelope.wrappedSecretKeyB64) {
    const packed = Buffer.from(envelope.wrappedSecretKeyB64, 'base64');
    const skIv = packed.subarray(0, 12);
    const skTag = packed.subarray(12, 28);
    const skEnc = packed.subarray(28);
    const skDecipher = createDecipheriv('aes-256-gcm', passphraseKey, skIv);
    skDecipher.setAAD(AAD);
    skDecipher.setAuthTag(skTag);
    const skPlain = Buffer.concat([skDecipher.update(skEnc), skDecipher.final()]);
    secretKeyBytes = new Uint8Array(skPlain);
  } else {
    throw new Error('Secret ML-KEM-768 key required to unwrap this backup.');
  }

  const kemCt = new Uint8Array(Buffer.from(envelope.kemCipherTextB64, 'base64'));
  const sharedSecret = ml_kem768.decapsulate(kemCt, secretKeyBytes);
  const hybridKey = combineHybridKey(sharedSecret, passphraseKey);

  const iv = Buffer.from(envelope.ivB64, 'base64');
  const tag = Buffer.from(envelope.tagB64, 'base64');
  const ct = Buffer.from(envelope.ciphertextB64, 'base64');

  const decipher = createDecipheriv('aes-256-gcm', hybridKey, iv);
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  return JSON.parse(plain) as T;
}
