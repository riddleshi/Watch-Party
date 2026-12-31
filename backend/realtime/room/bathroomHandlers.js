const crypto = require('node:crypto');
const {
  BATHROOM_REQUEST_TIMEOUT_MS,
  broadcastBathroomState,
  clearBathroomRequestTimeout,
  getBathroomState,
  roomBathroomStates,
} = require('./state');

// Registered by connection.registerRoomHandlers; state helpers are imported from room/state.js.

// Binds bathroom request/vote/end events to the authorized participant context.
function registerBathroomHandlers(context) {
  context.socket.on('bathroom:request', () => handleBathroomRequest(context));
  context.socket.on('bathroom:vote', (payload = {}) => handleBathroomVote(context, payload));
  context.socket.on('bathroom:end-break', () => handleBathroomEnd(context));
}

// Bound to bathroom:request; snapshots currently connected peers as the exact unanimous voter set.
function handleBathroomRequest({ io, socket, roomCode, participantId, displayName, participants }) {
  const state = getBathroomState(roomCode);
  if (state.activeBreak) {
    socket.emit('bathroom:error', { message: 'A bathroom break is already in progress.' });
    return;
  }
  if (state.pendingRequest) {
    socket.emit('bathroom:error', { message: 'A bathroom break request is already being voted on.' });
    return;
  }

  // Reconnecting participants cannot vote until connected again; the requester never votes for themself.
  const eligibleVoterIds = [...participants.values()]
    .filter((item) => item.participantId !== participantId && item.status === 'connected')
    .map((item) => item.participantId);
  if (eligibleVoterIds.length === 0) {
    socket.emit('bathroom:error', {
      message: 'At least one other connected participant is needed to approve a break.',
    });
    return;
  }

  const requestId = crypto.randomUUID();
  state.pendingRequest = {
    requestId,
    requesterId: participantId,
    requesterName: displayName,
    eligibleVoterIds,
    votesRequired: eligibleVoterIds.length,
    votes: [],
    expiresAt: Date.now() + BATHROOM_REQUEST_TIMEOUT_MS,
  };
  // Carry requestId into the timer so an old timeout cannot expire a newer request.
  state.timeout = setTimeout(
    () => expireBathroomRequest(io, roomCode, requestId),
    BATHROOM_REQUEST_TIMEOUT_MS,
  );
  state.timeout.unref();
  broadcastBathroomState(io, roomCode);
}

// Called by the request timeout; requestId prevents an older timer clearing a newer request.
function expireBathroomRequest(io, roomCode, requestId) {
  const latestState = roomBathroomStates.get(roomCode);
  if (latestState?.pendingRequest?.requestId !== requestId) return;
  latestState.pendingRequest = null;
  latestState.timeout = null;
  broadcastBathroomState(io, roomCode, 'The bathroom break request expired without enough votes.');
}

// Bound to bathroom:vote; matches request ID and socket identity before recording a single vote.
function handleBathroomVote({ io, socket, roomCode, participantId }, payload) {
  const state = getBathroomState(roomCode);
  const request = state.pendingRequest;
  if (
    !request ||
    payload.requestId !== request.requestId ||
    !request.eligibleVoterIds.includes(participantId)
  ) {
    socket.emit('bathroom:error', { message: 'There is no bathroom break vote for you to answer.' });
    return;
  }
  if (request.votes.some((vote) => vote.participantId === participantId)) {
    socket.emit('bathroom:error', { message: 'You have already voted on this break request.' });
    return;
  }
  if (payload.vote !== 'approve' && payload.vote !== 'reject') {
    socket.emit('bathroom:error', { message: 'Choose approve or reject.' });
    return;
  }

  request.votes.push({ participantId, vote: payload.vote });
  settleBathroomVote(io, roomCode, state, request);
}

// Called after each vote; starts only with all approvals, or rejects as soon as approval is impossible.
function settleBathroomVote(io, roomCode, state, request) {
  const approvals = request.votes.filter((vote) => vote.vote === 'approve').length;
  if (approvals >= request.votesRequired) {
    clearBathroomRequestTimeout(state);
    state.activeBreak = {
      requestId: request.requestId,
      requesterId: request.requesterId,
      requesterName: request.requesterName,
    };
    state.pendingRequest = null;
    broadcastBathroomState(io, roomCode);
    return;
  }

  // A single reject makes unanimity impossible even before the other participants vote.
  const remainingVotes = request.eligibleVoterIds.length - request.votes.length;
  if (approvals + remainingVotes < request.votesRequired) {
    clearBathroomRequestTimeout(state);
    state.pendingRequest = null;
    broadcastBathroomState(io, roomCode, 'The bathroom break request was not approved.');
    return;
  }
  broadcastBathroomState(io, roomCode);
}

// Bound to bathroom:end-break; only the identity recorded as requester may clear an active break.
function handleBathroomEnd({ io, socket, roomCode, participantId }) {
  const state = roomBathroomStates.get(roomCode);
  if (state?.activeBreak?.requesterId !== participantId) {
    socket.emit('bathroom:error', {
      message: 'Only the participant who requested the break can end it.',
    });
    return;
  }
  state.activeBreak = null;
  broadcastBathroomState(io, roomCode, 'The bathroom break has ended.');
}

module.exports = {
  registerBathroomHandlers,
};
