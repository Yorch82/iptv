import { AppError } from '../../domain/errors';
import type { VaultKdfParams, VaultRecord } from '../../domain/models';
import { db } from '../db/database';
import {
  DEFAULT_VAULT_KDF,
  base64ToBytes,
  bytesToBase64,
  decryptSecrets,
  deriveVaultKey,
  encryptSecrets,
  randomBytes,
} from './crypto';

const VAULT_ID = 'vault' as const;
export const MIN_MASTER_PASSWORD_LENGTH = 8;

/**
 * Caja fuerte local: cifra las credenciales Xtream y las URLs de lista con tokens.
 * La clave derivada y los secretos descifrados solo viven en memoria mientras está desbloqueada.
 */
export class VaultService {
  private key: Uint8Array | null = null;
  private secrets: Record<string, string> | null = null;

  constructor(private readonly kdf: VaultKdfParams = DEFAULT_VAULT_KDF) {}

  async isInitialized(): Promise<boolean> {
    return (await db.vault.get(VAULT_ID)) !== undefined;
  }

  isUnlocked(): boolean {
    return this.key !== null && this.secrets !== null;
  }

  async setup(password: string): Promise<void> {
    if (password.length < MIN_MASTER_PASSWORD_LENGTH) {
      throw new AppError('UNKNOWN', `La contraseña maestra debe tener al menos ${MIN_MASTER_PASSWORD_LENGTH} caracteres.`);
    }
    const existing = await db.vault.get(VAULT_ID);
    if (existing) throw new AppError('UNKNOWN', 'La caja fuerte ya está configurada.');

    const salt = randomBytes(16);
    const key = await deriveVaultKey(password, salt, this.kdf);
    const secrets: Record<string, string> = {};
    const payload = await encryptSecrets(key, secrets);
    const now = new Date().toISOString();
    const record: VaultRecord = {
      id: VAULT_ID,
      version: 1,
      kdf: { ...this.kdf },
      salt: bytesToBase64(salt),
      payload,
      createdAt: now,
      updatedAt: now,
    };
    await db.vault.put(record);
    this.key = key;
    this.secrets = secrets;
  }

  async unlock(password: string): Promise<void> {
    const record = await db.vault.get(VAULT_ID);
    if (!record) throw new AppError('VAULT_NOT_CONFIGURED');
    if (record.version !== 1 || record.kdf?.algorithm !== 'argon2id') throw new AppError('VAULT_MALFORMED');

    let key: Uint8Array;
    try {
      key = await deriveVaultKey(password, base64ToBytes(record.salt), record.kdf);
    } catch {
      throw new AppError('VAULT_MALFORMED');
    }
    const secrets = await decryptSecrets(key, record.payload);
    this.key = key;
    this.secrets = secrets;
  }

  lock(): void {
    this.key = null;
    this.secrets = null;
  }

  getSecret(ref: string): string {
    if (!this.secrets) throw new AppError('VAULT_LOCKED');
    const value = this.secrets[ref];
    if (value === undefined) throw new AppError('UNKNOWN', 'No se encontró el secreto solicitado en la caja fuerte.');
    return value;
  }

  hasSecret(ref: string): boolean {
    return this.secrets !== null && this.secrets[ref] !== undefined;
  }

  async putSecret(ref: string, value: string): Promise<void> {
    const secrets = this.requireSecrets();
    secrets[ref] = value;
    await this.persist(secrets);
  }

  /** Elimina un secreto si la caja fuerte está desbloqueada; si no, lo deja huérfano sin fallar. */
  async deleteSecret(ref: string): Promise<void> {
    if (!this.secrets) return;
    if (!(ref in this.secrets)) return;
    delete this.secrets[ref];
    await this.persist(this.secrets);
  }

  private requireSecrets(): Record<string, string> {
    if (!this.secrets || !this.key) throw new AppError('VAULT_LOCKED');
    return this.secrets;
  }

  private async persist(secrets: Record<string, string>): Promise<void> {
    if (!this.key) throw new AppError('VAULT_LOCKED');
    const record = await db.vault.get(VAULT_ID);
    if (!record) throw new AppError('VAULT_NOT_CONFIGURED');
    const payload = await encryptSecrets(this.key, secrets);
    await db.vault.put({ ...record, payload, updatedAt: new Date().toISOString() });
  }
}

/** Instancia de producción (parámetros Argon2id por defecto). */
export const vaultService = new VaultService();
