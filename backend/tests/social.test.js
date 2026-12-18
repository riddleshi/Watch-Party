const assert = require('node:assert/strict');
const test = require('node:test');
const db = require('../db/queries');
const socialController = require('../controllers/socialController');
const { sendFriendInviteNotification } = require('../utils/onesignal');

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

function requestHarness({ user = { id: 1, username: 'host', displayName: 'Host' }, params = {}, body = {}, query = {} } = {}) {
  return {
    user,
    params,
    body,
    query,
    isAuthenticated: () => Boolean(user),
  };
}

function stubDatabase(t, stubs) {
  const originalMethods = Object.fromEntries(
    Object.keys(stubs).map((name) => [name, db[name]]),
  );
  Object.assign(db, stubs);
  t.after(() => Object.assign(db, originalMethods));
}

async function callHandler(handler, req) {
  const res = responseHarness();
  let nextError;
  await handler(req, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}

function setOneSignalEnvironment(t) {
  const original = {
    appId: process.env.ONESIGNAL_APP_ID,
    apiKey: process.env.ONESIGNAL_REST_API_KEY,
    origin: process.env.WEB_ORIGIN,
  };
  process.env.ONESIGNAL_APP_ID = 'test-app-id';
  process.env.ONESIGNAL_REST_API_KEY = 'test-rest-key';
  process.env.WEB_ORIGIN = 'https://watch-party.example';
  t.after(() => {
    if (original.appId === undefined) delete process.env.ONESIGNAL_APP_ID;
    else process.env.ONESIGNAL_APP_ID = original.appId;
    if (original.apiKey === undefined) delete process.env.ONESIGNAL_REST_API_KEY;
    else process.env.ONESIGNAL_REST_API_KEY = original.apiKey;
    if (original.origin === undefined) delete process.env.WEB_ORIGIN;
    else process.env.WEB_ORIGIN = original.origin;
  });
}

test('OneSignal pushes use an external user alias and an expiring room invite URL', async (t) => {
  setOneSignalEnvironment(t);
  const originalFetch = global.fetch;
  let requestUrl;
  let requestOptions;
  global.fetch = async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return {
      ok: true,
      json: async () => ({ id: 'notice-1', recipients: 1 }),
    };
  };
  t.after(() => { global.fetch = originalFetch; });

  const result = await sendFriendInviteNotification({
    recipientId: 42,
    senderName: 'Host',
    roomCode: 'ABCDE12345',
    inviteToken: 'x'.repeat(43),
  });
  const payload = JSON.parse(requestOptions.body);
  const inviteUrl = new URL(payload.url);

  assert.equal(requestUrl, 'https://api.onesignal.com/notifications?c=push');
  assert.equal(requestOptions.headers.Authorization, 'Key test-rest-key');
  assert.deepEqual(payload.include_aliases, { external_id: ['42'] });
  assert.equal(payload.target_channel, 'push');
  assert.equal(inviteUrl.origin, 'https://watch-party.example');
  assert.equal(inviteUrl.pathname, '/joinRoom');
  assert.equal(inviteUrl.searchParams.get('roomCode'), 'ABCDE12345');
  assert.equal(inviteUrl.searchParams.get('invite'), 'x'.repeat(43));
  assert.deepEqual(result, { notificationId: 'notice-1', recipients: 1 });
});

test('friend room invite rejects users who are not room members', async (t) => {
  let notificationRequested = false;
  const originalFetch = global.fetch;
  global.fetch = async () => {
    notificationRequested = true;
    throw new Error('Should not send a notification.');
  };
  t.after(() => { global.fetch = originalFetch; });
  stubDatabase(t, {
    getRoomByCode: async () => ({ room_code: 'ABCDE12345', ended_at: null }),
    isRoomMember: async () => false,
  });

  const response = await callHandler(socialController.inviteFriend, requestHarness({
    params: { friendId: '42' },
    body: { roomCode: 'ABCDE12345' },
  }));

  assert.equal(response.statusCode, 403);
  assert.equal(notificationRequested, false);
});

test('friend room invite creates a private, account-bound token before sending push', async (t) => {
  setOneSignalEnvironment(t);
  const originalFetch = global.fetch;
  let inviteRow;
  let invitationPayload;
  global.fetch = async (_url, options) => {
    invitationPayload = JSON.parse(options.body);
    return { ok: true, json: async () => ({ id: 'notice-2', recipients: 0 }) };
  };
  t.after(() => { global.fetch = originalFetch; });
  stubDatabase(t, {
    getRoomByCode: async () => ({
      room_code: 'ABCDE12345',
      ended_at: null,
      visibility: 'private',
    }),
    isRoomMember: async () => true,
    getFriends: async () => [{ id: 42 }],
    createFriendRoomInvite: async (invite) => { inviteRow = invite; },
    deleteFriendRoomInvite: async () => {},
  });

  const response = await callHandler(socialController.inviteFriend, requestHarness({
    params: { friendId: '42' },
    body: { roomCode: 'ABCDE12345' },
  }));
  const inviteToken = new URL(invitationPayload.url).searchParams.get('invite');

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.accepted, true);
  assert.equal(response.body.recipients, 0);
  assert.equal(inviteRow.roomCode, 'ABCDE12345');
  assert.equal(inviteRow.inviterId, 1);
  assert.equal(inviteRow.inviteeId, 42);
  assert.equal(inviteRow.tokenHash.length, 64);
  assert.notEqual(inviteRow.tokenHash, inviteToken);
});

