const {
  disconnectTimers,
  getBathroomState,
  listParticipants,
  publicBathroomState,
  roomChatMessages,
  roomParticipants,
  sendRoomError,
} = require('./state');
const { initialPlaybackState, roomPlaybackStates } = require('./playbackState');
const { registerBathroomHandlers } = require('./bathroomHandlers');
const { registerChatHandlers } = require('./chatHandlers');
const { registerPlaybackHandlers } = require('./playbackHandlers');
const { registerPresenceHandlers } = require('./presenceHandlers');

// Called by roomRealtime's connection callback after authorization middleware sets socket.data.
function handleRoomConnection(io, socket, dependencies) {
  const context = createConnectionContext(io, socket, dependencies);
  if (!context) return;
  addParticipantToRoom(context);
  sendRoomJoined(context);
  registerRoomHandlers(context);
}

// Called by handleRoomConnection; assembles dependency/context state and rejects only new over-capacity IDs.
function createConnectionContext(io, socket, dependencies) {
  const {
    roomCode,
    room,
    participantId,
    displayName,
    role,
    databaseParticipantId,
  } = socket.data;
  let participants = roomParticipants.get(roomCode);
  if (!participants) {
    participants = new Map();
    roomParticipants.set(roomCode, participants);
  }

  const existing = participants.get(participantId);
  if (!existing && participants.size >= room.max_participants) {
    socket.emit('room:error', { message: 'This room is full.' });
    socket.disconnect(true);
    return null;
  }

  const timerKey = `${roomCode}:${participantId}`;
  // Reconnection during the grace window cancels deletion before the participant is reactivated.
  const reconnectTimer = disconnectTimers.get(timerKey);
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    disconnectTimers.delete(timerKey);
  }
  return {
    io,
    socket,
    roomCode,
    room,
    participantId,
    displayName,
    role,
    databaseParticipantId,
    participants,
    existing,
    timerKey,
    ...dependencies,
  };
}

// Called by handleRoomConnection; restores/creates the participant row and seeds playback state once per room.
function addParticipantToRoom(context) {
  const {
    io,
    socket,
    roomCode,
    room,
    participantId,
    displayName,
    role,
    databaseParticipantId,
    participants,
    existing,
    setRoomParticipantActive,
  } = context;
  const participant = existing ?? {
    participantId,
    displayName,
    role,
    joinedAt: new Date().toISOString(),
  };
  participant.displayName = displayName;
  participant.role = role;
  participant.status = 'connected';
  participant.socketId = socket.id;
  participants.set(participantId, participant);
  socket.join(roomCode);

  if (databaseParticipantId) {
    // A failed database mirror invalidates this connection rather than reporting false presence.
    setRoomParticipantActive(roomCode, databaseParticipantId, true).catch((error) => {
      sendRoomError(socket, error, 'Could not register your room presence.');
      socket.disconnect(true);
    });
  }
  if (!roomPlaybackStates.has(roomCode)) {
    roomPlaybackStates.set(roomCode, initialPlaybackState(room));
  }
}

// Called by handleRoomConnection; initial snapshot includes history/state while peers get join/reconnect notices.
function sendRoomJoined({ io, socket, roomCode, participantId, role, existing }) {
  socket.emit('room:joined', {
    participantId,
    role,
    participants: listParticipants(roomCode),
    chatMessages: roomChatMessages.get(roomCode) ?? [],
    bathroomState: publicBathroomState(getBathroomState(roomCode)),
    playbackState: roomPlaybackStates.get(roomCode),
    serverNow: Date.now(),
  });
  const participant = listParticipants(roomCode)
    .find((item) => item.participantId === participantId);
  socket.to(roomCode).emit('participant:event', {
    type: existing ? 'reconnected' : 'joined',
    participant,
  });
  io.to(roomCode).emit('participants:update', listParticipants(roomCode));
}

// Called after initial join; delegates events to bathroom/chat/playback/presence modules using one context.
function registerRoomHandlers(context) {
  context.socket.data.chatSentAt = [];
  registerBathroomHandlers(context);
  registerChatHandlers(context);
  registerPlaybackHandlers(context);
  registerPresenceHandlers(context);
}

module.exports = {
  handleRoomConnection,
};
