const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const express = require('express');
const http = require('node:http');
const session = require('express-session');
const test = require('node:test');
const { Server } = require('socket.io');
const { io: connectSocket } = require('socket.io-client');
const {
  initialPlaybackState,
  installRoomRealtime,
  parseYouTubeVideoId,
} = require('../realtime/roomRealtime');

function waitForEvent(socket, eventName, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(eventName, listener);
      reject(new Error(`Timed out waiting for ${eventName}.`));
    }, 4000);
    const listener = (payload) => {
      if (!predicate(payload)) return;
      clearTimeout(timeout);
      socket.off(eventName, listener);
      resolve(payload);
    };
    socket.on(eventName, listener);
  });
}

async function joinAsGuest(origin, roomCode, participantId, displayName) {
  const response = await fetch(`${origin}/test-join/${participantId}`);
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);

  const socket = connectSocket(origin, {
    autoConnect: false,
    auth: { roomCode },
    extraHeaders: { Cookie: cookie },
    transports: ['websocket'],
  });
  const joined = waitForEvent(socket, 'room:joined');
  socket.connect();
  return { socket, joined, displayName };
}

test('real-time rooms authorize participants and synchronize playback and presence', async (t) => {
  const roomCode = 'REALTIME01';
  const hostToken = 'host-secret-for-realtime-test';
  const room = {
    room_code: roomCode,
    name: 'Realtime test',
    visibility: 'public',
    host_name: 'Room host',
    host_token_hash: await bcrypt.hash(hostToken, 4),
    max_participants: 4,
    playback_control: 'host',
    is_locked: true,
    source_type: 'link',
    source_url: 'https://youtu.be/dQw4w9WgXcQ',
    playback_state: null,
  };
  const app = express();
  const sessionMiddleware = session({
    secret: 'realtime-test-session-secret',
    resave: false,
    saveUninitialized: false,
  });
  app.use(sessionMiddleware);
  app.get('/test-join/:participantId', (req, res) => {
    req.session.roomJoins = {
      [roomCode]: {
        participantId: req.params.participantId,
        displayName: `Guest ${req.params.participantId}`,
      },
    };
    res.sendStatus(200);
  });

  const server = http.createServer(app);
  const ioServer = new Server(server, { cors: { origin: '*' } });
  ioServer.engine.use(sessionMiddleware);
  installRoomRealtime(ioServer, {
    getRoomByCode: async (code) => (code === roomCode ? room : null),
    getRoomParticipantById: async () => null,
    getRoomHostParticipantId: async () => undefined,
    activateRoomParticipant: async () => ({ status: 'active' }),
    setRoomParticipantActive: async () => {},
    updateRoomPlaybackState: async (_code, state) => {
      room.playback_state = state;
    },
    updateRoomControls: async (_code, playbackControl, isLocked) => {
      room.playback_control = playbackControl;
      room.is_locked = isLocked;
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    await new Promise((resolve) => ioServer.close(resolve));
  });

  const host = connectSocket(origin, {
    autoConnect: false,
    auth: { roomCode, hostToken },
    transports: ['websocket'],
  });
  sockets.push(host);
  const hostJoined = waitForEvent(host, 'room:joined');
  host.connect();
  const hostInfo = await hostJoined;
  assert.equal(hostInfo.role, 'host');
  assert.equal(hostInfo.playbackState.videoId, 'dQw4w9WgXcQ');
  assert.equal(hostInfo.playbackState.controlsLocked, true);

  const guestResult = await joinAsGuest(origin, roomCode, 'one', 'Guest one');
  sockets.push(guestResult.socket);
  const guestInfo = await guestResult.joined;
  assert.equal(guestInfo.role, 'viewer');
  assert.equal(guestInfo.participants.length, 2);

  const denied = waitForEvent(guestResult.socket, 'room:error');
  guestResult.socket.emit('playback:command', { type: 'pause', position: 0 });
  assert.match((await denied).message, /locked/i);

  const hostRosterEvent = waitForEvent(host, 'participant:event', (event) => event.type === 'joined');
  const secondGuest = await joinAsGuest(origin, roomCode, 'two', 'Guest two');
  sockets.push(secondGuest.socket);
  await secondGuest.joined;
  assert.equal((await hostRosterEvent).participant.displayName, 'Guest two');

  const receivedChat = [
    waitForEvent(host, 'chat:message'),
    waitForEvent(secondGuest.socket, 'chat:message'),
    waitForEvent(guestResult.socket, 'chat:message'),
  ];
  const chatAcknowledgement = new Promise((resolve) => {
    guestResult.socket.emit('chat:send', {
      text: '  Hello, room!  ',
      displayName: 'Forged name',
      role: 'host',
    }, resolve);
  });
  const [hostChat, secondGuestChat, senderChat, acknowledgement] = await Promise.all([
    ...receivedChat,
    chatAcknowledgement,
  ]);
  assert.equal(acknowledgement.ok, true);
  assert.equal(acknowledgement.id, hostChat.id);
  assert.equal(hostChat.text, 'Hello, room!');
  assert.equal(hostChat.displayName, 'Guest one');
  assert.equal(hostChat.role, 'viewer');
  assert.equal(secondGuestChat.id, hostChat.id);
  assert.equal(senderChat.id, hostChat.id);

  const lateGuest = await joinAsGuest(origin, roomCode, 'three', 'Guest three');
  sockets.push(lateGuest.socket);
  const lateGuestInfo = await lateGuest.joined;
  assert.equal(lateGuestInfo.chatMessages.length, 1);
  assert.equal(lateGuestInfo.chatMessages[0].id, hostChat.id);

  const emptyChatError = waitForEvent(guestResult.socket, 'chat:error');
  guestResult.socket.emit('chat:send', { text: '   ' });
  assert.match((await emptyChatError).message, /1–500 characters/i);

  const longChatError = waitForEvent(guestResult.socket, 'chat:error');
  guestResult.socket.emit('chat:send', { text: 'x'.repeat(501) });
  assert.match((await longChatError).message, /1–500 characters/i);

  for (let index = 0; index < 4; index += 1) {
    guestResult.socket.emit('chat:send', { text: `Message ${index}` });
  }
  const rateLimitError = waitForEvent(guestResult.socket, 'chat:error');
  guestResult.socket.emit('chat:send', { text: 'Too many messages' });
  assert.match((await rateLimitError).message, /too quickly/i);

  const addedToGuest = waitForEvent(guestResult.socket, 'playback:update', (update) => (
    update.action === 'playlist-add'
  ));
  host.emit('playlist:change', {
    type: 'add',
    videoId: 'aqz-KE-bpKQ',
    title: 'Second video',
  });
  assert.equal((await addedToGuest).state.playlist.length, 2);
  assert.deepEqual(room.playback_state.videoHistory, [
    { videoId: 'dQw4w9WgXcQ', title: 'YouTube video dQw4w9WgXcQ' },
    { videoId: 'aqz-KE-bpKQ', title: 'Second video' },
  ]);

  const playbackOnGuest = waitForEvent(guestResult.socket, 'playback:update', (update) => (
    update.action === 'play'
  ));
  host.emit('playback:command', { type: 'play', position: 12 });
  const playingState = await playbackOnGuest;
  assert.equal(playingState.state.isPlaying, true);
  assert.equal(playingState.state.position, 12);

  const unlocked = waitForEvent(guestResult.socket, 'playback:update', (update) => (
    update.action === 'controls'
  ));
  host.emit('room:controls', { locked: false });
  assert.equal((await unlocked).state.controlsLocked, false);

  const selectedAtGuest = waitForEvent(guestResult.socket, 'playback:update', (update) => (
    update.action === 'select'
  ));
  host.emit('playback:command', {
    type: 'select',
    videoId: 'aqz-KE-bpKQ',
    isPlaying: true,
  });
  const selectedState = await selectedAtGuest;
  assert.equal(selectedState.state.videoId, 'aqz-KE-bpKQ');
  assert.equal(selectedState.state.isPlaying, true);

  const pausedBeforeSeek = waitForEvent(guestResult.socket, 'playback:update', (update) => (
    update.action === 'pause'
  ));
  host.emit('playback:command', { type: 'pause', position: 20 });
  assert.equal((await pausedBeforeSeek).state.isPlaying, false);

  const seekAtGuest = waitForEvent(guestResult.socket, 'playback:update', (update) => (
    update.action === 'seek'
  ));
  host.emit('playback:command', { type: 'seek', position: 21, isPlaying: true });
  const seekState = await seekAtGuest;
  assert.equal(seekState.state.position, 21);
  assert.equal(seekState.state.isPlaying, true);

  const playOnHost = waitForEvent(host, 'playback:update', (update) => (
    update.action === 'play' && update.participantId === 'one'
  ));
  guestResult.socket.emit('playback:command', { type: 'play', position: 4 });
  assert.equal((await playOnHost).state.isPlaying, true);

  const pauseOnHost = waitForEvent(host, 'playback:update', (update) => (
    update.action === 'pause' && update.participantId === 'one'
  ));
  guestResult.socket.emit('playback:command', { type: 'pause', position: 17 });
  assert.equal((await pauseOnHost).state.isPlaying, false);

  const removedFromGuest = waitForEvent(guestResult.socket, 'playback:update', (update) => (
    update.action === 'playlist-remove'
  ));
  host.emit('playlist:change', {
    type: 'remove',
    videoId: 'aqz-KE-bpKQ',
  });
  const removedState = await removedFromGuest;
  assert.equal(removedState.state.playlist.length, 1);
  assert.deepEqual(removedState.state.videoHistory, [
    { videoId: 'dQw4w9WgXcQ', title: 'YouTube video dQw4w9WgXcQ' },
    { videoId: 'aqz-KE-bpKQ', title: 'Second video' },
  ]);
  assert.deepEqual(room.playback_state.videoHistory, removedState.state.videoHistory);

  const leftToast = waitForEvent(host, 'participant:event', (event) => event.type === 'left');
  await new Promise((resolve, reject) => {
    guestResult.socket.timeout(1500).emit('room:leave', (error, response) => {
      if (error) reject(error);
      else resolve(response);
    });
  });
  assert.equal((await leftToast).participant.displayName, 'Guest one');

  const rejectedHost = connectSocket(origin, {
    autoConnect: false,
    auth: { roomCode, hostToken: 'not-the-host-token' },
    transports: ['websocket'],
  });
  sockets.push(rejectedHost);
  const rejected = waitForEvent(rejectedHost, 'connect_error');
  rejectedHost.connect();
  assert.match((await rejected).message, /join this room/i);
});

test('bathroom break requires unanimous approval from other participants and can only be ended by its requester', async (t) => {
  const roomCode = 'BREAK001';
  const hostToken = 'host-secret-for-bathroom-test';
  const room = {
    room_code: roomCode,
    name: 'Bathroom vote test',
    visibility: 'public',
    host_name: 'Room host',
    host_token_hash: await bcrypt.hash(hostToken, 4),
    max_participants: 5,
    playback_control: 'host',
    is_locked: true,
    source_type: 'link',
    source_url: null,
    playback_state: null,
  };
  const app = express();
  const sessionMiddleware = session({
    secret: 'bathroom-test-session-secret',
    resave: false,
    saveUninitialized: false,
  });
  app.use(sessionMiddleware);
  app.get('/test-join/:participantId', (req, res) => {
    req.session.roomJoins = {
      [roomCode]: {
        participantId: req.params.participantId,
        displayName: `Guest ${req.params.participantId}`,
      },
    };
    res.sendStatus(200);
  });

  const server = http.createServer(app);
  const ioServer = new Server(server, { cors: { origin: '*' } });
  ioServer.engine.use(sessionMiddleware);
  installRoomRealtime(ioServer, {
    getRoomByCode: async (code) => (code === roomCode ? room : null),
    getRoomParticipantById: async () => null,
    getRoomHostParticipantId: async () => undefined,
    activateRoomParticipant: async () => ({ status: 'active' }),
    setRoomParticipantActive: async () => {},
    updateRoomPlaybackState: async (_code, state) => {
      room.playback_state = state;
    },
    updateRoomControls: async () => {},
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    await new Promise((resolve) => ioServer.close(resolve));
  });

  const host = connectSocket(origin, {
    autoConnect: false,
    auth: { roomCode, hostToken },
    transports: ['websocket'],
  });
  sockets.push(host);
  const hostJoined = waitForEvent(host, 'room:joined');
  host.connect();
  await hostJoined;

  const guests = [];
  for (const id of ['one', 'two', 'three', 'four']) {
    const guest = await joinAsGuest(origin, roomCode, id, `Guest ${id}`);
    guests.push(guest.socket);
    sockets.push(guest.socket);
    await guest.joined;
  }

  const allParticipants = [host, ...guests];
  const requestUpdates = allParticipants.map((socket) => waitForEvent(
    socket,
    'bathroom:state',
    (state) => Boolean(state.pendingRequest),
  ));
  guests[0].emit('bathroom:request');
  const pendingStates = await Promise.all(requestUpdates);
  let pending = pendingStates[0].pendingRequest;
  assert.equal(pending.eligibleVoterIds.length, 4);
  assert.equal(pending.votesRequired, 4);

  const voteAndWait = async (socket, vote, expectedVotes, predicate) => {
    const update = waitForEvent(
      guests[0],
      'bathroom:state',
      (state) => (predicate
        ? predicate(state)
        : state.pendingRequest?.votes.length === expectedVotes),
    );
    socket.emit('bathroom:vote', { requestId: pending.requestId, vote });
    return update;
  };
  await voteAndWait(host, 'approve', 1);
  await voteAndWait(guests[1], 'approve', 2);
  await voteAndWait(guests[2], 'approve', 3);
  const rejected = await voteAndWait(
    guests[3],
    'reject',
    4,
    (state) => state.pendingRequest === null && /not approved/i.test(state.notice || ''),
  );
  assert.equal(rejected.activeBreak, null);

  const unanimousRequestUpdates = allParticipants.map((socket) => waitForEvent(
    socket,
    'bathroom:state',
    (state) => Boolean(state.pendingRequest),
  ));
  guests[0].emit('bathroom:request');
  const unanimousPending = await Promise.all(unanimousRequestUpdates);
  pending = unanimousPending[0].pendingRequest;
  assert.equal(pending.votesRequired, 4);

  await voteAndWait(host, 'approve', 1);
  await voteAndWait(guests[1], 'approve', 2);
  await voteAndWait(guests[2], 'approve', 3);
  const approvedUpdates = allParticipants.map((socket) => waitForEvent(
    socket,
    'bathroom:state',
    (state) => Boolean(state.activeBreak),
  ));
  guests[3].emit('bathroom:vote', { requestId: pending.requestId, vote: 'approve' });
  const approved = await Promise.all(approvedUpdates);
  approved.forEach((state) => {
    assert.equal(state.activeBreak.requesterId, 'one');
    assert.equal(state.activeBreak.requesterName, 'Guest one');
  });

  const unauthorizedEnd = waitForEvent(guests[1], 'bathroom:error');
  guests[1].emit('bathroom:end-break');
  assert.match((await unauthorizedEnd).message, /only the participant who requested/i);

  const endedUpdates = allParticipants.map((socket) => waitForEvent(
    socket,
    'bathroom:state',
    (state) => state.activeBreak === null,
  ));
  guests[0].emit('bathroom:end-break');
  const ended = await Promise.all(endedUpdates);
  ended.forEach((state) => {
    assert.match(state.notice, /break has ended/i);
  });
});

test('initial playback state parses the room YouTube link and ignores malformed stored state', () => {
  assert.equal(parseYouTubeVideoId('https://youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeVideoId('https://example.com/watch?v=dQw4w9WgXcQ'), null);

  const state = initialPlaybackState({
    source_url: 'https://youtu.be/dQw4w9WgXcQ',
    playback_state: '{not-json',
    is_locked: false,
    playback_control: 'everyone',
  });
  assert.equal(state.videoId, 'dQw4w9WgXcQ');
  assert.equal(state.playlist[0].videoId, 'dQw4w9WgXcQ');
  assert.deepEqual(state.videoHistory, [{
    videoId: 'dQw4w9WgXcQ',
    title: 'YouTube video dQw4w9WgXcQ',
  }]);
  assert.equal(state.controlsLocked, false);
});
