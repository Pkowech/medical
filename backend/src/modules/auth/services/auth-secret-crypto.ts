import { ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

const TWO_FACTOR_SECRET_PREFIX = 'v1:';

export function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function getTwoFactorEncryptionKey(
  encodedKey?: string,
): Buffer | null {
  if (!encodedKey) return null;
  if (!/^[A-Za-z0-9+/]{43}=$/.test(encodedKey)) {
    throw new ServiceUnavailableException(
      'TWO_FACTOR_ENCRYPTION_KEY must be a base64-encoded 32-byte key.',
    );
  }
  const key = Buffer.from(encodedKey, 'base64');
  if (key.length !== 32) {
    throw new ServiceUnavailableException(
      'TWO_FACTOR_ENCRYPTION_KEY must be a base64-encoded 32-byte key.',
    );
  }
  return key;
}

export function encryptTwoFactorSecret(secret: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(secret, 'utf8'),
    cipher.final(),
  ]);
  return [
    TWO_FACTOR_SECRET_PREFIX.slice(0, -1),
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url'),
  ].join(':');
}

export function decryptTwoFactorSecret(
  storedSecret: string,
  key: Buffer | null,
): { secret: string; isLegacyPlaintext: boolean } {
  if (!storedSecret.startsWith(TWO_FACTOR_SECRET_PREFIX)) {
    return { secret: storedSecret, isLegacyPlaintext: true };
  }
  if (!key) {
    throw new ServiceUnavailableException(
      'TWO_FACTOR_ENCRYPTION_KEY is required to read encrypted 2FA secrets.',
    );
  }

  try {
    const [version, ivValue, tagValue, encryptedValue, ...extra] =
      storedSecret.split(':');
    if (
      version !== TWO_FACTOR_SECRET_PREFIX.slice(0, -1) ||
      !ivValue ||
      !tagValue ||
      !encryptedValue ||
      extra.length > 0
    ) {
      throw new Error('Invalid encrypted 2FA secret format');
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivValue, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
    const secret = Buffer.concat([
      decipher.update(Buffer.from(encryptedValue, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
    return { secret, isLegacyPlaintext: false };
  } catch {
    throw new ServiceUnavailableException(
      'Stored two-factor credentials cannot be decrypted.',
    );
  }
}
