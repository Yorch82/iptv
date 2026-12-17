import 'fake-indexeddb/auto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/data/db/database';
import { VaultService } from '../src/data/vault/vaultService';
import { AppError } from '../src/domain/errors';
import type { VaultKdfParams } from '../src/domain/models';

// Parámetros rápidos solo para tests (en producción se usan los de DEFAULT_VAULT_KDF).
const TEST_KDF: VaultKdfParams = {
  algorithm: 'argon2id',
  iterations: 1,
  memorySize: 256,
  parallelism: 1,
  hashLength: 32,
};

async function resetDb(): Promise<void> {
  db.close();
  await db.delete();
  await db.open();
}

describe('caja fuerte cifrada', () => {
  beforeEach(async () => {
    await resetDb();
  });

  afterAll(async () => {
    db.close();
    await db.delete();
  });

  it('crea la caja fuerte, cifra secretos y nunca los guarda en claro', async () => {
    const vault = new VaultService(TEST_KDF);
    expect(await vault.isInitialized()).toBe(false);

    await vault.setup('contraseña-maestra');
    expect(await vault.isInitialized()).toBe(true);
    expect(vault.isUnlocked()).toBe(true);
    const payloadAfterSetup = (await db.vault.get('vault'))?.payload;

    const secretUrl = 'http://lista.example/playlist.m3u?token=TOKEN_SECRETO_123';
    await vault.putSecret('list:abc', JSON.stringify({ url: secretUrl }));

    const record = await db.vault.get('vault');
    expect(record).toBeDefined();
    const stored = JSON.stringify(record);
    expect(stored).not.toContain('TOKEN_SECRETO_123');
    expect(stored).not.toContain('contraseña-maestra');
    expect(stored).not.toContain('lista.example');
    expect(record?.kdf.algorithm).toBe('argon2id');
    // Cada escritura usa un IV nuevo, por lo que el payload cambia.
    expect(record?.payload).not.toBe(payloadAfterSetup);
    expect(vault.getSecret('list:abc')).toContain('TOKEN_SECRETO_123');
  });

  it('bloquea y desbloquea con la contraseña correcta; rechaza la incorrecta', async () => {
    const vault = new VaultService(TEST_KDF);
    await vault.setup('contraseña-maestra');
    await vault.putSecret('list:1', 'valor-secreto');
    vault.lock();

    expect(vault.isUnlocked()).toBe(false);
    expect(() => vault.getSecret('list:1')).toThrowError(AppError);

    await expect(vault.unlock('otra-contraseña')).rejects.toMatchObject({
      code: 'VAULT_WRONG_PASSWORD',
    });
    expect(vault.isUnlocked()).toBe(false);

    await vault.unlock('contraseña-maestra');
    expect(vault.getSecret('list:1')).toBe('valor-secreto');
  });

  it('persiste los cambios entre instancias y permite borrar secretos', async () => {
    const first = new VaultService(TEST_KDF);
    await first.setup('contraseña-maestra');
    await first.putSecret('list:1', 'uno');
    await first.putSecret('list:2', 'dos');

    const second = new VaultService(TEST_KDF);
    await second.unlock('contraseña-maestra');
    expect(second.getSecret('list:1')).toBe('uno');
    expect(second.getSecret('list:2')).toBe('dos');

    await second.deleteSecret('list:1');
    const third = new VaultService(TEST_KDF);
    await third.unlock('contraseña-maestra');
    expect(third.hasSecret('list:1')).toBe(false);
    expect(third.getSecret('list:2')).toBe('dos');
  });

  it('valida longitud mínima de la contraseña y evita configurar dos veces', async () => {
    const vault = new VaultService(TEST_KDF);
    await expect(vault.setup('corta')).rejects.toMatchObject({ code: 'UNKNOWN' });
    await vault.setup('contraseña-maestra');
    await expect(vault.setup('otra-contraseña')).rejects.toMatchObject({ code: 'UNKNOWN' });
  });

  it('detecta un payload manipulado o corrupto', async () => {
    const vault = new VaultService(TEST_KDF);
    await vault.setup('contraseña-maestra');
    await db.vault.update('vault', { payload: 'AAAA' });
    const second = new VaultService(TEST_KDF);
    await expect(second.unlock('contraseña-maestra')).rejects.toMatchObject({ code: 'VAULT_MALFORMED' });
  });
});
