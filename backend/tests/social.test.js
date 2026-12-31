const assert = require('node:assert/strict');
const test = require('node:test');
const db = require('../db/queries');
const socialController = require('../controllers/socialController');

// Controller-level regression tests for the dashboard social routes; the shared query facade is stubbed per test.

// Mocks Express's response chain while retaining status/body for endpoint assertions.
function responseHarness() {
  return {
    statusCode: 200,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

// Builds the minimal Express request fields consumed by the social controller handlers.
function requestHarness({ user = { id: 7 }, query = {}, params = {}, body = {} } = {}) {
  return { user, query, params, body };
}

// Replaces shared query methods for one test and restores them automatically after the test completes.
function stubDatabase(t, stubs) {
  const originalMethods = Object.fromEntries(
    Object.keys(stubs).map((name) => [name, db[name]]),
  );
  Object.assign(db, stubs);
  t.after(() => Object.assign(db, originalMethods));
}

// Runs an Express-style handler with the local request/response mocks and rethrows forwarded errors.
async function callHandler(handler, req) {
  const res = responseHarness();
  let nextError;
  await handler(req, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}

// Confirms short terms return an empty list without reaching the database.
test('user search ignores terms shorter than two characters', async (t) => {
  let searched = false;
  stubDatabase(t, {
    searchFriendUsers: async () => {
      searched = true;
      return [];
    },
  });

  const response = await callHandler(
    socialController.searchUsers,
    requestHarness({ query: { q: ' a ' } }),
  );

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { users: [] });
  assert.equal(searched, false);
});

// Confirms query normalization and authenticated-player ID are passed to the search helper.
test('user search trims the query and searches on behalf of the signed-in user', async (t) => {
  let searchArguments;
  const users = [{ id: 8, username: 'friend', displayName: 'Friend', avatarUrl: null }];
  stubDatabase(t, {
    searchFriendUsers: async (...args) => {
      searchArguments = args;
      return users;
    },
  });

  const response = await callHandler(
    socialController.searchUsers,
    requestHarness({ user: { id: 7 }, query: { q: '  friend  ' } }),
  );

  assert.deepEqual(searchArguments, [7, 'friend']);
  assert.deepEqual(response.body, { users });
});

// Confirms malformed IDs are rejected before database access.
test('friend request rejects invalid recipient IDs without reaching the database', async (t) => {
  let requested = false;
  stubDatabase(t, {
    createFriendRequest: async () => {
      requested = true;
      return { status: 'created', requestId: 1 };
    },
  });

  const response = await callHandler(
    socialController.sendFriendRequest,
    requestHarness({ body: { recipientId: 'not-an-id' } }),
  );

  assert.equal(response.statusCode, 400);
  assert.equal(requested, false);
});

// Confirms a successful insert maps to the expected HTTP 201 response.
test('friend request returns a created request ID', async (t) => {
  let requestArguments;
  stubDatabase(t, {
    createFriendRequest: async (...args) => {
      requestArguments = args;
      return { status: 'created', requestId: 12 };
    },
  });

  const response = await callHandler(
    socialController.sendFriendRequest,
    requestHarness({ user: { id: 7 }, body: { recipientId: 8 } }),
  );

  assert.deepEqual(requestArguments, [7, 8]);
  assert.equal(response.statusCode, 201);
  assert.deepEqual(response.body, { requestId: 12 });
});

// Confirms only valid incoming request actions reach the query layer with the correct accept boolean.
test('friend request action validates its ID and accept/decline action', async (t) => {
  const actions = [];
  stubDatabase(t, {
    respondToFriendRequest: async (...args) => {
      actions.push(args);
      return { status: args[2] ? 'accepted' : 'declined' };
    },
  });

  const invalidId = await callHandler(
    socialController.respondFriendRequest,
    requestHarness({ params: { requestId: '0', action: 'accept' } }),
  );
  const invalidAction = await callHandler(
    socialController.respondFriendRequest,
    requestHarness({ params: { requestId: '12', action: 'cancel' } }),
  );
  const accepted = await callHandler(
    socialController.respondFriendRequest,
    requestHarness({ user: { id: 8 }, params: { requestId: '12', action: 'accept' } }),
  );
  const declined = await callHandler(
    socialController.respondFriendRequest,
    requestHarness({ user: { id: 8 }, params: { requestId: '13', action: 'decline' } }),
  );

  assert.equal(invalidId.statusCode, 400);
  assert.equal(invalidAction.statusCode, 400);
  assert.deepEqual(actions, [[8, 12, true], [8, 13, false]]);
  assert.deepEqual(accepted.body, { status: 'accepted' });
  assert.deepEqual(declined.body, { status: 'declined' });
});
