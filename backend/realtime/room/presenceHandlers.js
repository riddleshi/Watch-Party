const {
  DISCONNECT_GRACE_MS,
  clearRoomBathroomState,
  disconnectTimers,
  listParticipants,
  reconcileBathroomDeparture,
  roomChatMessages,
  roomParticipants,
  sendRoomError,
} = require('./state');
const { roomPlaybackStates } = require('./playbackState');

// Registered by connection.registerRoomHandlers; uses state and playbackState maps to expire empty rooms.

// Binds explicit room:leave separately from network disconnect so each has its own lifecycle.
function registerPresenceHandlers(context) {
  context.socket.on('room:leave', (acknowledge) => handleRoomLeave(context, acknowledge));
  context.socket.on('disconnect', () => handleRoomDisconnect(context));
}

// Bound to room:leave; removes local presence now and acknowledges success after DB mirror completion.
async function handleRoomLeave(context, acknowledge) {
  const { socket, roomCode, participantId, databaseParticipantId, setRoomParticipantActive } = context;
  const current = context.participants.get(participantId);
  if (current?.socketId === socket.id) removeConnectedParticipant(context, current);

  if (databaseParticipantId) {
    try {
      await setRoomParticipantActive(roomCode, databaseParticipantId, false);
    } catch (error) {
      sendRoomError(socket, error, 'Could not update your room presence.');
      if (typeof acknowledge === 'function') acknowledge({ ok: false });
      return;
    }
  }
  socket.leave(roomCode);
  if (typeof acknowledge === 'function') acknowledge({ ok: true });
}

// Bound to disconnect; marks reconnecting for 30s, then removes only if no new socket reclaimed the identity.
function handleRoomDisconnect(context) {
  const { io, socket, roomCode, participantId, databaseParticipantId, setRoomParticipantActive } = context;
  const current = context.participants.get(participantId);
  if (!current || current.socketId !== socket.id) return;

  // Ignore delayed disconnect events from an older socket after a newer socket took over.
  current.status = 'reconnecting';
  delete current.socketId;
  io.to(roomCode).emit('participants:update', listParticipants(roomCode));
  const timer = setTimeout(() => {
    disconnectTimers.delete(context.timerKey);
    const latest = context.participants.get(participantId);
    // A reconnect clears this timer; this guard also prevents stale callbacks removing active users.
    if (!latest || latest.status !== 'reconnecting') return;

    context.participants.delete(participantId);
    reconcileBathroomDeparture(io, roomCode, participantId);
    if (databaseParticipantId) {
      setRoomParticipantActive(roomCode, databaseParticipantId, false).catch((error) => {
        sendRoomError(socket, error, 'Could not update your room presence.');
      });
    }
    broadcastParticipantLeft(context, latest);
    clearRoomStateIfEmpty(roomCode, context.participants);
  }, DISCONNECT_GRACE_MS);
  timer.unref();
  disconnectTimers.set(context.timerKey, timer);
}

// Called by explicit leave or grace timer; updates bathroom votes and empty-room cleanup before broadcasts.
function removeConnectedParticipant(context, participant) {
  const { io, socket, roomCode, participantId, timerKey, participants } = context;
  const timer = disconnectTimers.get(timerKey);
  if (timer) clearTimeout(timer);
  disconnectTimers.delete(timerKey);
  participants.delete(participantId);
  reconcileBathroomDeparture(io, roomCode, participantId);
  broadcastParticipantLeft(context, participant);
  clearRoomStateIfEmpty(roomCode, participants);
}

// Called after removal; emits the notification and stable participant snapshot consumed by RoomPlayerPage.
function broadcastParticipantLeft({ io, roomCode }, participant) {
  io.to(roomCode).emit('participant:event', {
    type: 'left',
    participant: {
      participantId: participant.participantId,
      displayName: participant.displayName,
      role: participant.role,
      joinedAt: participant.joinedAt,
      status: 'disconnected',
    },
  });
  io.to(roomCode).emit('participants:update', listParticipants(roomCode));
}

// Called after the final departure; clears ephemeral maps but leaves DB playback/history untouched.
function clearRoomStateIfEmpty(roomCode, participants) {
  if (participants.size !== 0) return;
  roomParticipants.delete(roomCode);
  roomPlaybackStates.delete(roomCode);
  roomChatMessages.delete(roomCode);
  clearRoomBathroomState(roomCode);
}

module.exports = {
  registerPresenceHandlers,
};
