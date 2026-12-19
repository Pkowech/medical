from ts_runtime import run_typescript


def test_login_timeout_is_not_reported_as_invalid_credentials():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const {
  AuthError,
  AuthErrorCode,
  getAuthErrorDetails,
} = require('./src/features/auth/services/authErrors.ts');

const credentialsError = getAuthErrorDetails('CredentialsSignin');
assert.equal(credentialsError.code, AuthErrorCode.SIGN_IN_UNCONFIRMED);
assert.match(credentialsError.message, /server is starting up/);

const timeoutError = getAuthErrorDetails(
  new AuthError(
    'Signing in is taking longer than expected.',
    AuthErrorCode.REQUEST_TIMEOUT,
    408,
  ),
);
assert.equal(timeoutError.code, AuthErrorCode.REQUEST_TIMEOUT);

const rateLimitError = getAuthErrorDetails(
  new AuthError('Too many attempts.', AuthErrorCode.RATE_LIMIT_EXCEEDED, 429),
);
assert.equal(rateLimitError.code, AuthErrorCode.RATE_LIMIT_EXCEEDED);
"""
    )
