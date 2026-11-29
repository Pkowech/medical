from ts_runtime import run_typescript


def test_opaque_token_hashing_and_authenticated_two_factor_encryption():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { ServiceUnavailableException } = require('@nestjs/common');
const {
  decryptTwoFactorSecret,
  encryptTwoFactorSecret,
  getTwoFactorEncryptionKey,
  hashOpaqueToken,
} = require('./src/modules/auth/services/auth-secret-crypto.ts');

const keyText = crypto.randomBytes(32).toString('base64');
const key = getTwoFactorEncryptionKey(keyText);
assert.equal(key.length, 32);
assert.equal(
  hashOpaqueToken('raw-session-token'),
  crypto.createHash('sha256').update('raw-session-token', 'utf8').digest('hex'),
);

const encrypted = encryptTwoFactorSecret('JBSWY3DPEHPK3PXP', key);
assert.notEqual(encrypted, 'JBSWY3DPEHPK3PXP');
assert.equal(
  decryptTwoFactorSecret(encrypted, key).secret,
  'JBSWY3DPEHPK3PXP',
);
assert.equal(
  decryptTwoFactorSecret('LEGACYBASE32SECRET', null).isLegacyPlaintext,
  true,
);
assert.throws(
  () => decryptTwoFactorSecret(encrypted, crypto.randomBytes(32)),
  error => error instanceof ServiceUnavailableException,
);
assert.throws(
  () => getTwoFactorEncryptionKey('not-a-valid-key'),
  error => error instanceof ServiceUnavailableException,
);
"""
    )
