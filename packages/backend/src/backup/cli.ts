import { createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEnvFile } from 'node:process';
import { ConfigError, parseDatabaseUrl, requireValue } from '../config.js';
import { createBackup, restoreBackup } from './backup.js';
import { BackupError, createBackupKeys } from './encryption.js';

const USAGE = `Usage:
  db:backup-keys <directory>   Create the two keys. Needs BACKUP_PASSPHRASE.
  db:backup <directory>        Save an encrypted backup. Needs BACKUP_PUBLIC_KEY_PATH.
  db:restore <file>            Fill an empty database. Needs BACKUP_PRIVATE_KEY_PATH and BACKUP_PASSPHRASE.`;

/** Create, save, and restore backups. pnpm runs it in packages/backend, so use absolute paths. */
async function main([command, path]: string[]): Promise<void> {
  // The API's file is the one that every setup has. Variables already set take precedence.
  if (existsSync('../../apps/api/.env')) loadEnvFile('../../apps/api/.env');
  const { env } = process;
  if (!path) throw new BackupError(USAGE);
  const readKey = (name: string) => {
    try {
      return readFileSync(requireValue(name, env[name]));
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      throw new ConfigError(`${name} must point to a readable file.`);
    }
  };
  const passphrase = () => requireValue('BACKUP_PASSPHRASE', env.BACKUP_PASSPHRASE);
  const database = () => ({ url: parseDatabaseUrl(env.DATABASE_URL), container: env.BACKUP_POSTGRES_CONTAINER || null });

  switch (command) {
    case 'keys': {
      const { publicKey, privateKey } = createBackupKeys(passphrase());
      // "wx" fails if the file exists. Without its old key, a backup is lost.
      writeFileSync(join(path, 'backup-private.pem'), privateKey, { mode: 0o600, flag: 'wx' });
      writeFileSync(join(path, 'backup-public.pem'), publicKey, { flag: 'wx' });
      return console.log('Move backup-private.pem and its passphrase to a place without backups. The server needs neither.');
    }
    case 'create':
      return console.log(await createBackup(database(), path, createPublicKey(readKey('BACKUP_PUBLIC_KEY_PATH')), new Date()));
    case 'restore': {
      const key = createPrivateKey({ key: readKey('BACKUP_PRIVATE_KEY_PATH'), passphrase: passphrase() });
      await restoreBackup(database(), path, key, new Date());
      return console.log('Restored. Now run db:deploy, and then start the API. It deletes what expired in the meantime.');
    }
    default:
      throw new BackupError(USAGE);
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const isExpected = error instanceof BackupError || error instanceof ConfigError;
  // Other messages can repeat a value of the settings.
  console.error(isExpected ? error.message : `Failed: ${(error as NodeJS.ErrnoException).code ?? 'unexpected error'}`);
  process.exitCode = 1;
});
