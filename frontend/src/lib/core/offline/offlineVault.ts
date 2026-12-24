import { initDB, type OfflineVaultEntry } from './db';

const VAULT_VERSION = 1;
const PBKDF2_ITERATIONS = 310_000;
const VERIFIER = new TextEncoder().encode('medtrack-offline-vault:v1');

let unlockedUserId: string | undefined;
let unlockedKey: CryptoKey | undefined;

function requireWebCrypto(): SubtleCrypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Secure offline storage is not supported by this browser.');
  }
  return crypto.subtle;
}

function toBufferSource(value: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(
    value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer,
  );
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number) {
  const subtle = requireWebCrypto();
  const material = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: toBufferSource(salt), iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function emitVaultChange(userId: string, unlocked: boolean) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('medtrack:offline-vault', { detail: { userId, unlocked } }));
  }
}

export async function getOfflineVaultEntry(
  userId: string,
): Promise<OfflineVaultEntry | undefined> {
  const db = await initDB();
  return db.get('offlineVault', userId);
}

export function isOfflineVaultUnlocked(userId: string): boolean {
  return unlockedUserId === userId && Boolean(unlockedKey);
}

export async function createOfflineVault(userId: string, passphrase: string): Promise<void> {
  if (passphrase.length < 12) {
    throw new Error('Use an offline passphrase with at least 12 characters.');
  }
  const db = await initDB();
  if (await db.get('offlineVault', userId)) {
    throw new Error('An offline passphrase is already configured for this account.');
  }

  const subtle = requireWebCrypto();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const verifierIv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, PBKDF2_ITERATIONS);
  const verifier = await subtle.encrypt(
    { name: 'AES-GCM', iv: toBufferSource(verifierIv) },
    key,
    toBufferSource(VERIFIER),
  );
  const entry: OfflineVaultEntry = {
    userId,
    version: VAULT_VERSION,
    iterations: PBKDF2_ITERATIONS,
    salt,
    verifierIv,
    verifier,
    createdAt: Date.now(),
  };
  await db.add('offlineVault', entry);
  unlockedUserId = userId;
  unlockedKey = key;
  emitVaultChange(userId, true);
}

export async function unlockOfflineVault(userId: string, passphrase: string): Promise<void> {
  const entry = await getOfflineVaultEntry(userId);
  if (!entry || entry.version !== VAULT_VERSION) {
    throw new Error('Offline passphrase is not configured for this account on this device.');
  }
  const key = await deriveKey(passphrase, entry.salt, entry.iterations);
  try {
    const verifier = await requireWebCrypto().decrypt(
      { name: 'AES-GCM', iv: toBufferSource(entry.verifierIv) },
      key,
      entry.verifier,
    );
    const decoded = new Uint8Array(verifier);
    if (decoded.length !== VERIFIER.length || decoded.some((byte, index) => byte !== VERIFIER[index])) {
      throw new Error('Incorrect offline passphrase.');
    }
  } catch {
    throw new Error('Incorrect offline passphrase.');
  }
  unlockedUserId = userId;
  unlockedKey = key;
  emitVaultChange(userId, true);
}

export function lockOfflineVault(userId?: string): void {
  if (userId && unlockedUserId !== userId) return;
  const previousUserId = unlockedUserId;
  unlockedUserId = undefined;
  unlockedKey = undefined;
  if (previousUserId) emitVaultChange(previousUserId, false);
}

export async function encryptOfflineValue(userId: string, value: unknown): Promise<{
  version: number;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
}> {
  if (!isOfflineVaultUnlocked(userId) || !unlockedKey) {
    throw new Error('Unlock offline storage before saving cached data.');
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = await requireWebCrypto().encrypt(
    { name: 'AES-GCM', iv: toBufferSource(iv) },
    unlockedKey,
    toBufferSource(plaintext),
  );
  return { version: VAULT_VERSION, iv, ciphertext };
}

export async function encryptOfflineBytes(userId: string, value: ArrayBuffer): Promise<{
  version: number;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
}> {
  if (!isOfflineVaultUnlocked(userId) || !unlockedKey) {
    throw new Error('Unlock offline storage before saving cached data.');
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await requireWebCrypto().encrypt(
    { name: 'AES-GCM', iv: toBufferSource(iv) },
    unlockedKey,
    value,
  );
  return { version: VAULT_VERSION, iv, ciphertext };
}

export async function decryptOfflineBytes(
  userId: string,
  encrypted: { version: number; iv: Uint8Array; ciphertext: ArrayBuffer },
): Promise<ArrayBuffer> {
  if (!isOfflineVaultUnlocked(userId) || !unlockedKey) {
    throw new Error('Unlock offline storage to read cached data.');
  }
  if (encrypted.version !== VAULT_VERSION) {
    throw new Error('Cached data uses an unsupported offline encryption version.');
  }
  return requireWebCrypto().decrypt(
    { name: 'AES-GCM', iv: toBufferSource(encrypted.iv) },
    unlockedKey,
    encrypted.ciphertext,
  );
}

export async function decryptOfflineValue<T>(
  userId: string,
  encrypted: { version: number; iv: Uint8Array; ciphertext: ArrayBuffer },
): Promise<T> {
  if (!isOfflineVaultUnlocked(userId) || !unlockedKey) {
    throw new Error('Unlock offline storage to read cached data.');
  }
  if (encrypted.version !== VAULT_VERSION) {
    throw new Error('Cached data uses an unsupported offline encryption version.');
  }
  const plaintext = await requireWebCrypto().decrypt(
    { name: 'AES-GCM', iv: toBufferSource(encrypted.iv) },
    unlockedKey,
    encrypted.ciphertext,
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}
