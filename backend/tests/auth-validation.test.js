const test = require('node:test');
const assert = require('node:assert/strict');
const { isValidLogin, isValidRegistration } = require('../controllers/authController');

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
