from ts_runtime import run_typescript


def test_drive_materials_fall_back_to_the_connected_owner_account():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { MaterialsService } =
  require('./src/modules/education/courses/services/materials.service.ts');

const service = Object.create(MaterialsService.prototype);
const connectionLookups = [];
service.googleDrive = {
  isUserConnected: async userId => {
    connectionLookups.push(userId);
    return userId === 'connected-owner';
  },
};

(async () => {
  assert.equal(
    await service.resolveDriveAuthUserId(
      { driveAuthUserId: 'explicit-owner' },
      'connected-owner',
    ),
    'explicit-owner',
  );
  assert.deepEqual(connectionLookups, []);

  assert.equal(
    await service.resolveDriveAuthUserId({}, 'connected-owner'),
    'connected-owner',
  );
  assert.equal(
    await service.resolveDriveAuthUserId({}, 'unconnected-owner'),
    undefined,
  );
  assert.deepEqual(connectionLookups, ['connected-owner', 'unconnected-owner']);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
