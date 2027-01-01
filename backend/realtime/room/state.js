const MAX_CHAT_MESSAGE_LENGTH = 500;
const MAX_CHAT_HISTORY = 100;
const CHAT_RATE_LIMIT = 5;
const CHAT_RATE_WINDOW_MS = 5000;
const DISCONNECT_GRACE_MS = 30000;
const BATHROOM_REQUEST_TIMEOUT_MS = 60000;

const roomParticipants = new Map();
const roomChatMessages = new Map();
const roomBathroomStates = new Map();
const roomQueues = new Map();
const disconnectTimers = new Map();

// Shared process-local maps/constants imported by connection and event-handler modules.

// Called by connection/presence handlers before sending participant snapshots to clients.
function listParticipants(roomCode) {
  return [...(roomParticipants.get(roomCode)?.values() ?? [])]
    .map(({ participantId, displayName, role, joinedAt, status }) => ({
      participantId,
      displayName,
      role,
      joinedAt,
      status,
    }))
    .sort((left, right) => (
      Number(right.role === 'host') - Number(left.role === 'host') ||
      left.joinedAt.localeCompare(right.joinedAt)
    ));
}

// Called by bathroomHandlers to create/retrieve the room's single mutable request/vote object.
function getBathroomState(roomCode) {
  let state = roomBathroomStates.get(roomCode);
  if (!state) {
    state = { pendingRequest: null, activeBreak: null, timeout: null };
    roomBathroomStates.set(roomCode, state);
  }
  return state;
}

// Called by connection.sendRoomJoined and broadcastBathroomState to omit internal timer handles.
function publicBathroomState(state) {
  return {
    pendingRequest: state.pendingRequest
      ? {
        requestId: state.pendingRequest.requestId,
        requesterId: state.pendingRequest.requesterId,
        requesterName: state.pendingRequest.requesterName,
        eligibleVoterIds: state.pendingRequest.eligibleVoterIds,
        votesRequired: state.pendingRequest.votesRequired,
        votes: state.pendingRequest.votes,
        expiresAt: state.pendingRequest.expiresAt,
      }
      : null,
    activeBreak: state.activeBreak,
  };
}

// Called by bathroomHandlers and departure reconciliation to publish every bathroom-state transition.
function broadcastBathroomState(io, roomCode, notice) {
  const state = roomBathroomStates.get(roomCode);
  if (!state) return;
  io.to(roomCode).emit('bathroom:state', {
    ...publicBathroomState(state),
    ...(notice ? { notice } : {}),
  });
}

// Called whenever a request settles, expires, or loses its requester; safe to call repeatedly.
function clearBathroomRequestTimeout(state) {
  if (state.timeout) clearTimeout(state.timeout);
  state.timeout = null;
}

// Called by presenceHandlers on departure to remove that identity and recompute vote feasibility.
function reconcileBathroomDeparture(io, roomCode, participantId) {
  const state = roomBathroomStates.get(roomCode);
  if (!state) return;
  endBreakWhenRequesterLeaves(io, roomCode, participantId, state);

  const request = state.pendingRequest;
  if (!request) return;
  if (request.requesterId === participantId) {
    clearBathroomRequestTimeout(state);
    state.pendingRequest = null;
    broadcastBathroomState(io, roomCode, 'The bathroom break request was canceled because its requester left.');
    return;
  }
  if (!request.eligibleVoterIds.includes(participantId)) return;

  request.eligibleVoterIds = request.eligibleVoterIds.filter((id) => id !== participantId);
  request.votes = request.votes.filter((vote) => vote.participantId !== participantId);
  settleBathroomRequestAfterDeparture(io, roomCode, state, request);
}

// Internal to reconcileBathroomDeparture; clears a break only if its requester identity left.
function endBreakWhenRequesterLeaves(io, roomCode, participantId, state) {
  if (state.activeBreak?.requesterId !== participantId) return;
  state.activeBreak = null;
  broadcastBathroomState(io, roomCode, 'The bathroom break ended because its requester left the room.');
}

// Internal to reconcileBathroomDeparture; updates the quorum after removing a departed eligible voter.
function settleBathroomRequestAfterDeparture(io, roomCode, state, request) {
  if (request.eligibleVoterIds.length === 0) {
    clearBathroomRequestTimeout(state);
    state.pendingRequest = null;
    broadcastBathroomState(io, roomCode, 'The bathroom break request was canceled because no voters remain.');
    return;
  }

  // Recompute against voters still present, then account for uncast votes in the feasibility check.
  request.votesRequired = request.eligibleVoterIds.length;
  const approvals = request.votes.filter((vote) => vote.vote === 'approve').length;
  const remainingVotes = request.eligibleVoterIds.length - request.votes.length;
  if (approvals >= request.votesRequired) {
    clearBathroomRequestTimeout(state);
    state.activeBreak = {
      requestId: request.requestId,
      requesterId: request.requesterId,
      requesterName: request.requesterName,
    };
    state.pendingRequest = null;
    broadcastBathroomState(io, roomCode);
  } else if (approvals + remainingVotes < request.votesRequired) {
    clearBathroomRequestTimeout(state);
    state.pendingRequest = null;
    broadcastBathroomState(io, roomCode, 'The bathroom break request was not approved.');
  } else {
    broadcastBathroomState(io, roomCode);
  }
}

// Called by presenceHandlers after the final departure; clears all room-scoped bathroom state/timers.
function clearRoomBathroomState(roomCode) {
  const state = roomBathroomStates.get(roomCode);
  if (state) clearBathroomRequestTimeout(state);
  roomBathroomStates.delete(roomCode);
}

// Called by playbackHandlers to serialize DB writes within one room while letting other rooms proceed.
function serializeRoomUpdate(roomCode, operation) {
  const previous = roomQueues.get(roomCode) ?? Promise.resolve();
  // Ignore the prior operation's rejection only for queue progression; that operation still reports its own error.
  const next = previous.catch(() => {}).then(operation);
  roomQueues.set(roomCode, next);
  return next.finally(() => {
    // A later operation may already own this queue entry; do not erase its pending work.
    if (roomQueues.get(roomCode) === next) roomQueues.delete(roomCode);
  });
}

// Called by connection and event handlers after failures; logs detail server-side, emits safe text to socket.
function sendRoomError(socket, error, message) {
  console.error('Watch room realtime operation failed:', error);
  socket.emit('room:error', { message });
}

module.exports = {
  BATHROOM_REQUEST_TIMEOUT_MS,
  CHAT_RATE_LIMIT,
  CHAT_RATE_WINDOW_MS,
  DISCONNECT_GRACE_MS,
  MAX_CHAT_HISTORY,
  MAX_CHAT_MESSAGE_LENGTH,
  broadcastBathroomState,
  clearBathroomRequestTimeout,
  clearRoomBathroomState,
  disconnectTimers,
  getBathroomState,
  listParticipants,
  publicBathroomState,
  reconcileBathroomDeparture,
  roomBathroomStates,
  roomChatMessages,
  roomParticipants,
  sendRoomError,
  serializeRoomUpdate,
};
