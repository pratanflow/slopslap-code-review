import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { ConfigError } from '../config.js';

const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/** Encrypt a secret for the database with AES-256-GCM. The purpose names its field, so that two cannot be swapped. */
export function encryptSecret(installationKey: string, purpose: string, secret: string): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(installationKey), iv).setAAD(Buffer.from(purpose));
  return Buffer.concat([iv, cipher.update(secret, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}

export function decryptSecret(installationKey: string, purpose: string, encrypted: string): string {
  const data = Buffer.from(encrypted, 'base64');
  try {
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(installationKey), data.subarray(0, IV_LENGTH))
      .setAAD(Buffer.from(purpose))
      .setAuthTag(data.subarray(-TAG_LENGTH));
    return Buffer.concat([decipher.update(data.subarray(IV_LENGTH, -TAG_LENGTH)), decipher.final()]).toString('utf8');
  } catch {
    throw new ConfigError('INSTALLATION_KEY is not the one that encrypted the settings in the database.');
  }
}

function deriveKey(installationKey: string): Buffer {
  return Buffer.from(hkdfSync('sha256', installationKey, '', 'slopslap-installation-secrets', 32));
}
