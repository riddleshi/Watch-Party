const bcrypt = require('bcryptjs');
const { getRoomJoin, parseParticipantToken } = require('../../controllers/room/helpers');

// Called by createRoomAuthorization for each handshake; the client cannot assign itself host privileges.
async function isHostCredentialValid(hostToken, room) {
  return typeof hostToken === 'string' &&
    hostToken.length <= 128 &&
    typeof room.host_token_hash === 'string' &&
    await bcrypt.compare(hostToken, room.host_token_hash);
}

// Called by handshake middleware; returns null for invalid credentials and false for denied activation.
async function getTokenGuest(roomCode, token, dependencies, next) {
  const parsedToken = parseParticipantToken(token);
  if (!parsedToken) return null;

  const candidate = await dependencies.getRoomParticipantById(
    roomCode,
    parsedToken.participantId,
  );
  // Activation applies the same admission-lock/capacity rules as HTTP joining before socket access.
  if (
    candidate?.role !== 'guest' ||
    !(await bcrypt.compare(parsedToken.secret, candidate.token_hash ?? ''))
  ) {
    return null;
  }

  const activation = await dependencies.activateRoomParticipant(
    roomCode,
    candidate.participant_id,
  );
  if (activation.status !== 'active') {
    const messages = {
      locked: 'This watch room is not accepting new participants.',
      full: 'This watch room is full.',
    };
    next(new Error(messages[activation.status] || 'Join this room before connecting.'));
    return false;
  }
  return candidate;
}

// Called by handshake middleware after credentials resolve; connection.js consumes these trusted fields.
async function setSocketIdentity(socket, roomCode, room, host, tokenGuest, sessionGuest, dependencies) {
  const guest = tokenGuest ?? sessionGuest;
  if (!host && !guest) return false;

  const hostParticipantId = host
    ? await dependencies.getRoomHostParticipantId(roomCode)
    : null;
  socket.data.roomCode = roomCode;
  socket.data.room = room;
  socket.data.role = host ? 'host' : 'viewer';
  socket.data.participantId = host
    ? (hostParticipantId ?? `host:${socket.request.sessionID}`)
    : (tokenGuest?.participant_id ?? guest.participantId);
  // Token guests expose their DB row; session-only guests keep backward-compatible in-memory IDs.
  socket.data.databaseParticipantId = host
    ? hostParticipantId
    : (tokenGuest?.participant_id ?? sessionGuest?.participantId ?? null);
  socket.data.displayName = host
    ? room.host_name
    : (tokenGuest?.display_name ?? guest.displayName);
  return true;
}

// Installed by roomRealtime.installRoomRealtime; authorizes before connection.handleRoomConnection runs.
function createRoomAuthorization(dependencies) {
  // Socket.IO calls this middleware for each handshake; it must call next only after identity validation.
  return async function authorizeRoomSocket(socket, next) {
    const roomCode = typeof socket.handshake.auth?.roomCode === 'string'
      ? socket.handshake.auth.roomCode.trim().toUpperCase()
      : '';
    if (!/^[A-Z0-9]{5,10}$/.test(roomCode)) {
      return next(new Error('This watch room link is invalid.'));
    }

    try {
      const room = await dependencies.getRoomByCode(roomCode);
      if (!room) return next(new Error('This watch room could not be found.'));
      if (room.ended_at) return next(new Error('This room has ended.'));

      // A bad/absent token guest may still use an existing Express room session, but grants no new access.
      const host = await isHostCredentialValid(socket.handshake.auth?.hostToken, room);
      const tokenGuest = await getTokenGuest(
        roomCode,
        socket.handshake.auth?.participantToken,
        dependencies,
        next,
      );
      if (tokenGuest === false) return undefined;

      const sessionGuest = getRoomJoin({ session: socket.request.session }, roomCode);
      const authorized = await setSocketIdentity(
        socket,
        roomCode,
        room,
        host,
        tokenGuest,
        sessionGuest,
        dependencies,
      );
      if (!authorized) return next(new Error('Join this room before connecting.'));
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = {
  createRoomAuthorization,
};
