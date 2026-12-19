const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('../db/queries');
const {
  changePassword,
  currentUser,
  isValidAvatar,
  isValidDisplayName,
  isValidLogin,
  isValidPasswordChange,
  isValidRegistration,
  updateProfile,
} = require('../controllers/authController');

function createResponse() {
  return {
    statusCode: 200,
    payload: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
}

test('registration accepts valid credentials', () => {
  assert.equal(isValidRegistration({
    username: 'watch_party_1',
    email: 'viewer@example.com',
    password: 'a-valid-password',
  }), true);
});

test('registration rejects invalid username, weak password, and overlong bcrypt input', () => {
  assert.equal(isValidRegistration({
    username: 'ab',
    email: 'viewer@example.com',
    password: 'a-valid-password',
  }), false);
  assert.equal(isValidRegistration({
    username: 'viewer_1',
    email: 'viewer@example.com',
    password: 'short',
  }), false);
  assert.equal(isValidRegistration({
    username: 'viewer_1',
    email: 'viewer@example.com',
    password: '界'.repeat(25),
  }), false);
});

test('login validates an email and a bounded password', () => {
  assert.equal(isValidLogin({ email: 'viewer@example.com', password: 'secret' }), true);
  assert.equal(isValidLogin({ email: 'not-an-email', password: 'secret' }), false);
  assert.equal(isValidLogin({ email: 'viewer@example.com', password: '' }), false);
});

test('current-user check returns a successful signed-out response', () => {
  const response = createResponse();
  currentUser({ isAuthenticated: () => false }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.payload, { authenticated: false });
});

test('profile validation accepts a display name and safe image data URLs', () => {
  assert.equal(isValidDisplayName({ displayName: '  Mira K.  ' }), true);
  assert.equal(isValidDisplayName({ displayName: ' '.repeat(2) }), false);
  assert.equal(isValidDisplayName({ displayName: 'x'.repeat(81) }), false);
  assert.equal(isValidAvatar({ avatarUrl: null }), true);
  assert.equal(isValidAvatar({ avatarUrl: 'data:image/jpeg;base64,SGVsbG8=' }), true);
  assert.equal(isValidAvatar({ avatarUrl: 'data:image/svg+xml;base64,PHN2Zz4=' }), false);
});

test('password changes require bounded current and new passwords', () => {
  assert.equal(isValidPasswordChange({ currentPassword: 'current', newPassword: 'a-new-password' }), true);
  assert.equal(isValidPasswordChange({ currentPassword: '', newPassword: 'a-new-password' }), false);
  assert.equal(isValidPasswordChange({ currentPassword: 'current', newPassword: 'short' }), false);
  assert.equal(isValidPasswordChange({ currentPassword: 'current', newPassword: 'x'.repeat(73) }), false);
});

test('profile updates persist display name and cropped avatar', async () => {
  const originalUpdate = db.updatePlayerProfile;
  let savedProfile;
  db.updatePlayerProfile = async (...values) => {
    savedProfile = values;
    return { id: 7, username: 'viewer_1', displayName: values[1], avatarUrl: values[2] };
  };

  try {
    const response = createResponse();
    await updateProfile({
      body: { displayName: ' Mira ', avatarUrl: 'data:image/jpeg;base64,SGVsbG8=' },
      user: { id: 7 },
    }, response, (error) => { throw error; });

    assert.deepEqual(savedProfile, [7, 'Mira', 'data:image/jpeg;base64,SGVsbG8=']);
    assert.equal(response.statusCode, 200);
    assert.equal(response.payload.user.displayName, 'Mira');
  } finally {
    db.updatePlayerProfile = originalUpdate;
  }
});

test('password change saves a new hash and revokes other sessions only', async () => {
  const originalGetUser = db.getUser;
  const originalUpdatePassword = db.updatePlayerPassword;
  const currentPassword = 'old-password';
  const newPassword = 'new-password-123';
  const currentHash = await bcrypt.hash(currentPassword, 4);
  let savedHash;
  const destroyedSessions = [];
  db.getUser = async () => ({ password: currentHash });
  db.updatePlayerPassword = async (_id, passwordHash) => { savedHash = passwordHash; };
  const req = {
    body: { currentPassword, newPassword },
    user: { id: 7, email: 'viewer@example.com' },
    sessionID: 'current-session',
    sessionStore: {
      all(callback) {
        callback(null, {
          'current-session': { passport: { user: 7 } },
          'other-session': { passport: { user: 7 } },
          'different-user-session': { passport: { user: 8 } },
        });
      },
      destroy(sessionId, callback) {
        destroyedSessions.push(sessionId);
        callback(null);
      },
    },
  };

  try {
    const response = createResponse();
    await changePassword(req, response, (error) => { throw error; });

    assert.equal(response.statusCode, 200);
    assert.equal(await bcrypt.compare(newPassword, savedHash), true);
    assert.deepEqual(destroyedSessions, ['other-session']);
    assert.equal(response.payload.revokedSessions, 1);
  } finally {
    db.getUser = originalGetUser;
    db.updatePlayerPassword = originalUpdatePassword;
  }
});
