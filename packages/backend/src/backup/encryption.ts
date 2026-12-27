import {
  constants,
  createCipheriv,
  createDecipheriv,
  generateKeyPairSync,
  type KeyObject,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
} from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { Transform, type TransformCallback } from 'node:stream';

/*
 * The format of a backup file:
 *   "SLOPSLAP-BACKUP-1\n", the time as 8 bytes, the length of the wrapped key as 2 bytes, the wrapped key, 12 bytes of
 *   IV, the encrypted dump, and 16 bytes that prove that nothing was changed, including everything before the dump.
 * Each file has its own AES-256-GCM key. Only the private RSA key can unwrap it, and making a backup does not need it.
 */
const MAGIC = Buffer.from('SLOPSLAP-BACKUP-1\n');
const FIXED_LENGTH = MAGIC.length + 8 + 2;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const PADDING = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };

export class BackupError extends Error {}

export function createBackupKeys(passphrase: string): { publicKey: string; privateKey: string } {
  return generateKeyPairSync('rsa', {
    modulusLength: 3072,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase },
  });
}

/** Encrypt a stream so that only the owner of the private key can read it. */
export function encryptBackup(publicKey: KeyObject, createdAt: Date): Transform {
  const key = randomBytes(32);
  const iv = randomBytes(IV_LENGTH);
  const wrappedKey = publicEncrypt({ key: publicKey, ...PADDING }, key);
  const fixed = Buffer.alloc(FIXED_LENGTH);
  MAGIC.copy(fixed);
  fixed.writeBigUInt64BE(BigInt(createdAt.getTime()), MAGIC.length);
  fixed.writeUInt16BE(wrappedKey.length, MAGIC.length + 8);
  const header = Buffer.concat([fixed, wrappedKey, iv]);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(header);
  return new Transform({
    construct(this: Transform, done: (error?: Error) => void) {
      this.push(header);
      done();
    },
    transform(chunk: Buffer, _, done: TransformCallback) {
      done(null, cipher.update(chunk));
    },
    flush(done: TransformCallback) {
      done(null, Buffer.concat([cipher.final(), cipher.getAuthTag()]));
    },
  });
}

/** Open a backup and check that nobody changed it. Only then does anything leave this function. */
export async function openBackup(path: string, privateKey: KeyObject) {
  const { header, tag, end } = await readFrame(path);
  const wrappedKey = header.subarray(FIXED_LENGTH, -IV_LENGTH);
  let key: Buffer;
  try {
    key = privateDecrypt({ key: privateKey, ...PADDING }, wrappedKey);
  } catch {
    throw new BackupError('The private key does not belong to this backup.');
  }
  const decrypt = () => {
    const decipher = createDecipheriv('aes-256-gcm', key, header.subarray(-IV_LENGTH)).setAAD(header).setAuthTag(tag);
    // An empty dump would make "end" come before "start".
    return createReadStream(path, { start: header.length, end }).pipe(decipher);
  };
  try {
    // Read everything once, because the proof is at the end.
    for await (const _ of decrypt());
  } catch {
    throw new BackupError('The backup is damaged or was changed.');
  }
  return { createdAt: new Date(Number(header.readBigUInt64BE(MAGIC.length))), read: decrypt };
}

async function readFrame(path: string): Promise<{ header: Buffer; tag: Buffer; end: number }> {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const read = async (length: number, position: number) => {
      if (position < 0 || position + length > size) throw new BackupError('This is not a complete backup.');
      const { buffer } = await file.read(Buffer.alloc(length), 0, length, position);
      return buffer;
    };
    const fixed = await read(FIXED_LENGTH, 0);
    if (!fixed.subarray(0, MAGIC.length).equals(MAGIC)) throw new BackupError('This is not a backup of Slopslap.');
    const header = await read(FIXED_LENGTH + fixed.readUInt16BE(MAGIC.length + 8) + IV_LENGTH, 0);
    const end = size - TAG_LENGTH - 1;
    if (end < header.length) throw new BackupError('This is not a complete backup.');
    return { header, tag: await read(TAG_LENGTH, end + 1), end };
  } finally {
    await file.close();
  }
}
