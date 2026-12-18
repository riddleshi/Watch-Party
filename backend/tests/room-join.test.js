const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const test = require('node:test');
const db = require('../db/queries');
const pool = require('../db/pool');
const {
  getRoom,
  getRoomLobby,
  getRoomPreview,
  joinRoom,
  terminateRoom,
} = require('../controllers/roomController');

const publicRoom = {
  room_code: 'ABCDE12345',
  name: 'Movie night',
  description: 'Bring snacks',
  visibility: 'public',
  password_hash: null,
  host_token_hash: null,
  max_participants: 4,
  playback_control: 'host',
  source_type: 'link',
  source_url: 'https://youtu.be/dQw4w9WgXcQ',
  host_name: 'Host',
  is_locked: true,
  join_locked: false,
  playback_state: { videoId: 'dQw4w9WgXcQ', playlist: [] },
};

function responseHarness() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function makeRequest({ body = {}, headers = {}, session = {} } = {}) {
  return {
    body,
    params: { roomCode: publicRoom.room_code },
    session,
    get(name) {
      return headers[name.toLowerCase()];
    },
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
  await handler(req, res, (error) => {
    nextError = error;
  });
  if (nextError) throw nextError;
  return res;
}

test('public room preview has room details but does not reveal what is playing', async (t) => {
  stubDatabase(t, {
    getRoomByCode: async () => publicRoom,
    countRoomParticipants: async () => 2,
  });

  const res = await callHandler(getRoomPreview, makeRequest());

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.room.name, 'Movie night');
  assert.equal(res.body.room.participantCount, 2);
  assert.equal(Object.hasOwn(res.body.room, 'hostName'), false);
  assert.equal(Object.hasOwn(res.body.room, 'sourceUrl'), false);
  assert.equal(Object.hasOwn(res.body.room, 'playbackState'), false);
});

test('missing rooms return 404 from preview and join handlers', async (t) => {
  stubDatabase(t, {
    getRoomByCode: async () => null,
  });

  const preview = await callHandler(getRoomPreview, makeRequest());
  const join = await callHandler(joinRoom, makeRequest({
    body: { displayName: 'Guest' },
  }));

  assert.equal(preview.statusCode, 404);
  assert.equal(join.statusCode, 404);
});

test('private room preview returns only its access details and participant count', async (t) => {
  stubDatabase(t, {
    getRoomByCode: async () => ({
      ...publicRoom,
      visibility: 'private',
      password_hash: 'secret-hash',
    }),
    countRoomParticipants: async () => 1,
  });

  const res = await callHandler(getRoomPreview, makeRequest());

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.room, {
    roomCode: publicRoom.room_code,
    visibility: 'private',
    maxParticipants: 4,
    isAdmissionLocked: false,
    isEnded: false,
    participantCount: 1,
  });
  assert.equal(JSON.stringify(res.body).includes('secret-hash'), false);
});

test('public room details do not reveal its video source before joining', async (t) => {
  stubDatabase(t, {
    getRoomByCode: async () => publicRoom,
  });

  const res = await callHandler(getRoom, makeRequest());

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.room.isJoined, false);
  assert.equal(res.body.room.hostName, null);
  assert.equal(res.body.room.sourceUrl, null);
});

test('joining a public room returns a participant token and creates a safe session identity', async (t) => {
  let createdParticipant;
  stubDatabase(t, {
    getRoomByCode: async () => publicRoom,
    createRoomParticipant: async (participant) => {
      createdParticipant = participant;
      return { status: 'created' };
    },
    deleteRoomParticipant: async () => {},
  });
  const req = makeRequest({ body: { displayName: '  Guest  ' } });
  req.session.save = (callback) => callback(null);

  const res = await callHandler(joinRoom, req);

  assert.equal(res.statusCode, 200);
  assert.match(res.body.participantToken, /^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/i);
  assert.equal(res.body.room.displayName, 'Guest');
  assert.equal(createdParticipant.displayName, 'Guest');
  assert.equal(createdParticipant.normalizedName, 'guest');
  assert.equal(req.session.roomJoins[publicRoom.room_code].participantToken, res.body.participantToken);
});

test('wrong private-room passwords return 401 without creating a participant', async (t) => {
  const privateRoom = {
    ...publicRoom,
    visibility: 'private',
    password_hash: await bcrypt.hash('correct-password', 4),
  };
  let participantCreated = false;
  stubDatabase(t, {
    getRoomByCode: async () => privateRoom,
    createRoomParticipant: async () => {
      participantCreated = true;
      return { status: 'created' };
    },
  });

  test('a valid friend invite joins a private room without exposing its password', async (t) => {
    const inviteToken = 'a'.repeat(43);
    let createdParticipant;
    stubDatabase(t, {
      getRoomByCode: async () => ({
        ...publicRoom,
        visibility: 'private',
        password_hash: await bcrypt.hash('private-password', 4),
      }),
      hasValidFriendRoomInvite: async (_tokenHash, playerId, roomCode) => (
        playerId === 8 && roomCode === publicRoom.room_code
      ),
      createRoomParticipant: async (participant) => {
        createdParticipant = participant;
        return { status: 'created' };
      },
      deleteRoomParticipant: async () => {},
    });
    const req = makeRequest({
      body: { displayName: 'Friend', inviteToken },
    });
    req.isAuthenticated = () => true;
    req.user = { id: 8 };
    req.session.save = (callback) => callback(null);

    const res = await callHandler(joinRoom, req);

    assert.equal(res.statusCode, 200);
    assert.equal(createdParticipant.playerId, 8);
    assert.equal(createdParticipant.inviteTokenHash.length, 64);
    assert.notEqual(createdParticipant.inviteTokenHash, inviteToken);
  });

  const res = await callHandler(joinRoom, makeRequest({
    body: { displayName: 'Guest', password: 'wrong-password' },
  }));

  assert.equal(res.statusCode, 401);
  assert.equal(participantCreated, false);
});

test('join rejects ended rooms before creating a participant', async (t) => {
  let participantCreated = false;
  stubDatabase(t, {
    getRoomByCode: async () => ({ ...publicRoom, ended_at: new Date() }),
    createRoomParticipant: async () => {
      participantCreated = true;
      return { status: 'created' };
    },
  });

  const res = await callHandler(joinRoom, makeRequest({
    body: { displayName: 'Guest' },
  }));

  assert.equal(res.statusCode, 410);
  assert.match(res.body.message, /room has ended/i);
  assert.equal(participantCreated, false);
});

test('join rejects missing names and maps locked, full, and duplicate-name outcomes', async (t) => {
  const originalHash = bcrypt.hash;
  const originalGetRoom = db.getRoomByCode;
  const originalCreateParticipant = db.createRoomParticipant;
  bcrypt.hash = async () => 'participant-token-hash';
  t.after(() => {
    bcrypt.hash = originalHash;
    db.getRoomByCode = originalGetRoom;
    db.createRoomParticipant = originalCreateParticipant;
  });
  db.getRoomByCode = async () => publicRoom;

  const missingName = await callHandler(joinRoom, makeRequest());
  assert.equal(missingName.statusCode, 400);

  const outcomes = [
    ['locked', 403],
    ['full', 409],
    ['name_taken', 409],
  ];
  for (const [status, expectedStatus] of outcomes) {
    db.createRoomParticipant = async () => ({ status });
    const req = makeRequest({ body: { displayName: 'Guest' } });
    req.session.save = (callback) => callback(null);
    const res = await callHandler(joinRoom, req);
    assert.equal(res.statusCode, expectedStatus);
  }
});

test('lobby requires a participant token and only returns room members after verifying it', async (t) => {
  const participantId = 'c8c883e1-e3d9-4aed-94e3-1718a2ae3149';
  const secret = 'a'.repeat(43);
  const tokenHash = await bcrypt.hash(secret, 4);
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ title: 'Video title from YouTube' }),
  });
  t.after(() => {
    global.fetch = originalFetch;
  });
  stubDatabase(t, {
    getRoomByCode: async () => publicRoom,
    getRoomParticipantById: async () => ({
      participant_id: participantId,
      display_name: 'Guest',
      role: 'guest',
      token_hash: tokenHash,
    }),
    activateRoomParticipant: async () => ({ status: 'active' }),
    getRoomParticipants: async () => [{
      participant_id: participantId,
      display_name: 'Guest',
      role: 'guest',
      joined_at: new Date('2026-01-01T00:00:00Z'),
    }],
  });
  const res = await callHandler(getRoomLobby, makeRequest({
    headers: { 'x-room-participant-token': `${participantId}.${secret}` },
  }));

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.participants[0].displayName, 'Guest');
  assert.equal(res.body.playbackState.videoId, 'dQw4w9WgXcQ');
  assert.equal(res.body.playbackState.videoTitle, 'Video title from YouTube');
  assert.equal(Object.hasOwn(res.body, 'participantToken'), false);
});

test('lobby rejects missing or invalid participant tokens', async (t) => {
  stubDatabase(t, {
    getRoomByCode: async () => publicRoom,
  });

  const res = await callHandler(getRoomLobby, makeRequest());

  assert.equal(res.statusCode, 401);
  assert.equal(Object.hasOwn(res.body, 'participants'), false);
  assert.equal(Object.hasOwn(res.body, 'playbackState'), false);
});

test('ended rooms reject player and lobby requests', async (t) => {
  const endedRoom = { ...publicRoom, ended_at: new Date() };
  stubDatabase(t, {
    getRoomByCode: async () => endedRoom,
  });

  const player = await callHandler(getRoom, makeRequest());
  const lobby = await callHandler(getRoomLobby, makeRequest());

  assert.equal(player.statusCode, 410);
  assert.equal(lobby.statusCode, 410);
  assert.match(player.body.message, /room has ended/i);
  assert.match(lobby.body.message, /room has ended/i);
});

test('only the host can terminate a room and connected clients receive a redirect event', async (t) => {
  const hostToken = 'host-secret';
  const room = {
    ...publicRoom,
    host_token_hash: await bcrypt.hash(hostToken, 4),
  };
  let endCount = 0;
  const emitted = [];
  const disconnected = [];
  const io = {
    to(roomCode) {
      return {
        emit(eventName, payload) {
          emitted.push({ roomCode, eventName, payload });
        },
      };
    },
    in(roomCode) {
      return {
        disconnectSockets(close) {
          disconnected.push({ roomCode, close });
        },
      };
    },
  };
  stubDatabase(t, {
    getRoomByCode: async () => room,
    endRoom: async () => {
      endCount += 1;
      return { status: 'ended', room: { ...room, ended_at: new Date() } };
    },
  });
  const request = makeRequest({
    headers: { 'x-room-host-token': hostToken },
  });
  request.app = { get: () => io };

  const nonHost = await callHandler(terminateRoom, makeRequest());
  const host = await callHandler(terminateRoom, request);

  assert.equal(nonHost.statusCode, 403);
  assert.equal(endCount, 1);
  assert.equal(host.statusCode, 200);
  assert.equal(host.body.alreadyEnded, false);
  assert.deepEqual(emitted, [{
    roomCode: publicRoom.room_code,
    eventName: 'room:ended',
    payload: {
      roomCode: publicRoom.room_code,
      redirectTo: `/memory-wall?room=${publicRoom.room_code}`,
    },
  }]);
  assert.deepEqual(disconnected, [{ roomCode: publicRoom.room_code, close: true }]);
});

test('ending an already ended room twice is harmless and only notifies once', async (t) => {
  const hostToken = 'host-secret';
  const room = {
    ...publicRoom,
    host_token_hash: await bcrypt.hash(hostToken, 4),
  };
  const endedAt = new Date();
  let endCount = 0;
  let eventCount = 0;
  const io = {
    to() {
      return { emit: () => { eventCount += 1; } };
    },
    in() {
      return { disconnectSockets() {} };
    },
  };
  stubDatabase(t, {
    getRoomByCode: async () => room,
    endRoom: async () => {
      endCount += 1;
      return endCount === 1
        ? { status: 'ended', room: { ...room, ended_at: endedAt } }
        : { status: 'already_ended', room: { ...room, ended_at: endedAt } };
    },
  });
  const request = makeRequest({
    headers: { 'x-room-host-token': hostToken },
  });
  request.app = { get: () => io };

  const first = await callHandler(terminateRoom, request);
  const second = await callHandler(terminateRoom, request);

  assert.equal(first.statusCode, 200);
  assert.equal(first.body.alreadyEnded, false);
  assert.equal(second.statusCode, 200);
  assert.equal(second.body.alreadyEnded, true);
  assert.equal(second.body.endedAt, endedAt);
  assert.equal(endCount, 2);
  assert.equal(eventCount, 1);
});

test('room creation inserts the host participant in the room transaction', async (t) => {
  const calls = [];
  const originalConnect = pool.connect;
  pool.connect = async () => ({
    async query(sql) {
      calls.push(sql.trim());
      return { rows: [] };
    },
    release() {},
  });
  t.after(() => {
    pool.connect = originalConnect;
  });

  await db.createRoom({
    roomCode: 'ABCDE12345',
    name: 'Movie night',
    description: null,
    visibility: 'public',
    passwordHash: null,
    hostTokenHash: 'host-hash',
    maxParticipants: 4,
    playbackControl: 'host',
    sourceType: 'link',
    sourceUrl: 'https://youtu.be/dQw4w9WgXcQ',
    hostName: 'Host',
    hostParticipantId: 'c8c883e1-e3d9-4aed-94e3-1718a2ae3149',
  });

  assert.equal(calls[0], 'BEGIN');
  assert.match(calls[1], /INSERT INTO rooms/);
  assert.match(calls[2], /INSERT INTO room_participants/);
  assert.equal(calls[3], 'COMMIT');
});

test('ending a room stores its memory and deactivates members in one transaction', async (t) => {
  const calls = [];
  const endedAt = new Date('2026-12-18T00:00:00Z');
  const originalConnect = pool.connect;
  pool.connect = async () => ({
    async query(sql, values) {
      const statement = sql.trim();
      calls.push({ statement, values });
      if (statement.startsWith('SELECT room_code, name, visibility')) {
        return {
          rows: [{
            room_code: publicRoom.room_code,
            name: publicRoom.name,
            visibility: publicRoom.visibility,
            source_url: publicRoom.sourceUrl,
            created_at: new Date('2026-12-17T23:00:00Z'),
            ended_at: null,
          }],
        };
      }
      if (statement.startsWith('SELECT COALESCE')) {
        return { rows: [{ member_names: ['Host', 'Guest'] }] };
      }
      if (statement.startsWith('UPDATE rooms')) {
        return { rows: [{ ended_at: endedAt }] };
      }
      if (statement.startsWith('SELECT player_id, display_name')) {
        return { rows: [] };
      }
      return { rows: [] };
    },
    release() {},
  });
  t.after(() => {
    pool.connect = originalConnect;
  });

  const result = await db.endRoom(publicRoom.room_code);

  assert.equal(result.status, 'ended');
  assert.equal(result.room.ended_at, endedAt);
  assert.equal(calls[0].statement, 'BEGIN');
  assert.match(calls[1].statement, /FOR UPDATE/);
  assert.match(calls[2].statement, /jsonb_agg/);
  assert.match(calls[3].statement, /UPDATE rooms/);
  assert.match(calls[4].statement, /UPDATE room_participants/);
  assert.match(calls[5].statement, /INSERT INTO room_memories/);
  assert.deepEqual(calls[5].values, [
    publicRoom.room_code,
    publicRoom.name,
    publicRoom.visibility,
    JSON.stringify(['Host', 'Guest']),
    endedAt,
  ]);
  assert.match(calls[6].statement, /SELECT player_id/);
  assert.equal(calls[7].statement, 'COMMIT');
});
