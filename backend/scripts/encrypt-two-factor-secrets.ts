import 'dotenv/config';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import {
  decryptTwoFactorSecret,
  encryptTwoFactorSecret,
  getTwoFactorEncryptionKey,
} from '../src/modules/auth/services/auth-secret-crypto';

async function main(): Promise<void> {
  const key = getTwoFactorEncryptionKey(
    process.env.TWO_FACTOR_ENCRYPTION_KEY,
  );
  if (!key) {
    throw new Error(
      'Set TWO_FACTOR_ENCRYPTION_KEY before encrypting stored 2FA secrets.',
    );
  }

  const prisma = new PrismaService();
  let encryptedCount = 0;
  let cursor: string | undefined;
  try {
    await prisma.$connect();
    while (true) {
      const settings = await prisma.userSecuritySettings.findMany({
        where: { twoFactorSecret: { not: null } },
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        orderBy: { id: 'asc' },
        take: 100,
        select: { id: true, twoFactorSecret: true },
      });
      if (settings.length === 0) break;

      for (const setting of settings) {
        cursor = setting.id;
        const secret = setting.twoFactorSecret;
        if (!secret) continue;
        if (secret.startsWith('v1:')) {
          decryptTwoFactorSecret(secret, key);
          continue;
        }
        const result = await prisma.userSecuritySettings.updateMany({
          where: { id: setting.id, twoFactorSecret: secret },
          data: { twoFactorSecret: encryptTwoFactorSecret(secret, key) },
        });
        encryptedCount += result.count;
      }
    }

    console.log(`Encrypted ${encryptedCount} legacy two-factor secret(s).`);
  } finally {
    await prisma.onModuleDestroy();
  }
}

main().catch((error: unknown) => {
  console.error('Failed to encrypt legacy two-factor secrets.', error);
  process.exitCode = 1;
});
