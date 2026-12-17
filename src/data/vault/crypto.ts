import { gcm } from '@noble/ciphers/aes.js';
import { argon2id } from 'hash-wasm';
import { AppError } from '../../domain/errors';
import type { VaultKdfParams } from '../../domain/models';

/** Parámetros por defecto: Argon2id con ~19 MiB de memoria (recomendación OWASP). */
export const DEFAULT_VAULT_KDF: VaultKdfParams = {
  algorithm: 'argon2id',
  iterations: 2,
  memorySize: 19_456,
  parallelism: 1,
  hashLength: 32,
};

const VAULT_VERSION = 1;

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Deriva una clave AES-256 a partir de la contraseña maestra usando Argon2id.
 * Devuelve la clave en bruto (32 bytes); el cifrado AES-256-GCM se hace con @noble/ciphers,
 * que produce el mismo formato estándar que WebCrypto y funciona también fuera de contextos
 * seguros (por ejemplo, al abrir Butaca por HTTP en la red local).
 */
export async function deriveVaultKey(
  password: string,
  salt: Uint8Array,
  kdf: VaultKdfParams,
): Promise<Uint8Array> {
  const rawKey = await argon2id({
    password,
    salt,
    iterations: kdf.iterations,
    memorySize: kdf.memorySize,
    parallelism: kdf.parallelism,
    hashLength: kdf.hashLength,
    outputType: 'binary',
  });
  return new Uint8Array(rawKey);
}

/** Cifra el mapa de secretos con AES-256-GCM. Devuelve base64(iv || ciphertext || tag). */
export async function encryptSecrets(key: Uint8Array, secrets: Record<string, string>): Promise<string> {
  const iv = randomBytes(12);
  const plaintext = new TextEncoder().encode(JSON.stringify({ v: VAULT_VERSION, secrets }));
  const ciphertext = gcm(key, iv).encrypt(plaintext);
  const combined = new Uint8Array(iv.length + ciphertext.length);
  combined.set(iv, 0);
  combined.set(ciphertext, iv.length);
  return bytesToBase64(combined);
}

/** Descifra el payload de la caja fuerte. Lanza VAULT_WRONG_PASSWORD si la clave no es correcta. */
export async function decryptSecrets(key: Uint8Array, payload: string): Promise<Record<string, string>> {
  let combined: Uint8Array;
  try {
    combined = base64ToBytes(payload);
  } catch {
    throw new AppError('VAULT_MALFORMED');
  }
  if (combined.length < 12 + 16) throw new AppError('VAULT_MALFORMED');

  const iv = combined.slice(0, 12);
  const ciphertext = combined.slice(12);
  let plaintext: Uint8Array;
  try {
    plaintext = gcm(key, iv).decrypt(ciphertext);
  } catch {
    // GCM no distingue entre clave incorrecta y payload manipulado.
    throw new AppError('VAULT_WRONG_PASSWORD');
  }

  try {
    const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as { v?: number; secrets?: unknown };
    if (parsed.v !== VAULT_VERSION || !parsed.secrets || typeof parsed.secrets !== 'object') {
      throw new Error('Formato inesperado');
    }
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed.secrets as Record<string, unknown>)) {
      if (typeof v === 'string') result[k] = v;
    }
    return result;
  } catch {
    throw new AppError('VAULT_MALFORMED');
  }
}
