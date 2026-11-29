from ts_runtime import run_typescript


def test_two_factor_setup_persists_an_encrypted_secret():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Module } = require('node:module');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'speakeasy') {
    return {
      generateSecret: () => ({ base32: 'JBSWY3DPEHPK3PXP', ascii: 'secret' }),
      totp: { verify: () => false },
      otpauthURL: () => 'otpauth://test',
    };
  }
  if (request === 'qrcode') return { toDataURL: async () => 'qr-code' };
  return originalLoad.call(this, request, parent, isMain);
};

const { SecurityService } =
  require('./src/modules/auth/services/security.service.ts');
let storedSecret;
const service = Object.create(SecurityService.prototype);
service.configService = {
  get: name =>
    name === 'TWO_FACTOR_ENCRYPTION_KEY'
      ? crypto.randomBytes(32).toString('base64')
      : undefined,
};
service.prisma = {
  user: {
    findUnique: async () => ({ id: 'user-1', email: 'learner@example.test' }),
  },
  userSecuritySettings: {
    findUnique: async () => null,
    create: async ({ data }) => {
      storedSecret = data.twoFactorSecret;
      return data;
    },
  },
};

(async () => {
  const result = await service.setupTwoFactor('user-1');
  assert.equal(result.secret, 'JBSWY3DPEHPK3PXP');
  assert.equal(result.qrCode, 'qr-code');
  assert.match(storedSecret, /^v1:/);
  assert.notEqual(storedSecret, result.secret);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
