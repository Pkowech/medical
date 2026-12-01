from ts_runtime import run_typescript


def test_service_unavailable_errors_keep_their_http_status_and_message():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ServiceUnavailableException } = require('@nestjs/common');
const { handleServiceError } = require('./src/common/utils/error.utils.ts');

const unavailable = new ServiceUnavailableException(
  'Unable to read this material from Google Drive.',
);
assert.throws(
  () => handleServiceError(unavailable, { error() {} }, 'preview'),
  error => {
    assert.equal(error, unavailable);
    assert.equal(error.getStatus(), 503);
    assert.equal(error.message, 'Unable to read this material from Google Drive.');
    return true;
  },
);
"""
    )
