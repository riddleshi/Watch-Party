const crypto = require('node:crypto');
const {
  CHAT_RATE_LIMIT,
  CHAT_RATE_WINDOW_MS,
  MAX_CHAT_HISTORY,
  MAX_CHAT_MESSAGE_LENGTH,
  roomChatMessages,
} = require('./state');

// Registered by connection.registerRoomHandlers; chat history and limits are defined in room/state.js.

// Binds chat:send after handshake authorization so payloads cannot choose their sender identity.
function registerChatHandlers(context) {
  context.socket.on('chat:send', (payload = {}, acknowledge) => {
    handleChatSend(context, payload, acknowledge);
  });
}

// Bound to chat:send; validates text, rate-limits this socket, retains the latest 100, and broadcasts.
function handleChatSend(
  { io, socket, roomCode, participantId, displayName, role },
  payload,
  acknowledge,
) {
  const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
  if (!text || text.length > MAX_CHAT_MESSAGE_LENGTH) {
    return rejectChatMessage(
      socket,
      acknowledge,
      `Chat messages must contain 1–${MAX_CHAT_MESSAGE_LENGTH} characters.`,
    );
  }

  const now = Date.now();
  // Drop timestamps outside the rolling five-second window before checking the five-message cap.
  socket.data.chatSentAt = socket.data.chatSentAt
    .filter((timestamp) => now - timestamp < CHAT_RATE_WINDOW_MS);
  if (socket.data.chatSentAt.length >= CHAT_RATE_LIMIT) {
    return rejectChatMessage(
      socket,
      acknowledge,
      'You are sending messages too quickly. Please wait a moment.',
    );
  }
  socket.data.chatSentAt.push(now);

  const message = {
    id: crypto.randomUUID(),
    participantId,
    displayName,
    role,
    text,
    sentAt: new Date(now).toISOString(),
  };
  // Keep only the latest bounded history; it is in-memory and intentionally not database-persisted.
  const messages = roomChatMessages.get(roomCode) ?? [];
  messages.push(message);
  if (messages.length > MAX_CHAT_HISTORY) {
    messages.splice(0, messages.length - MAX_CHAT_HISTORY);
  }
  roomChatMessages.set(roomCode, messages);
  io.to(roomCode).emit('chat:message', message);
  if (typeof acknowledge === 'function') acknowledge({ ok: true, id: message.id });
}

// Called by handleChatSend for validation/rate failures; reports through event and optional ack.
function rejectChatMessage(socket, acknowledge, message) {
  socket.emit('chat:error', { message });
  if (typeof acknowledge === 'function') acknowledge({ ok: false, message });
}

module.exports = {
  registerChatHandlers,
};
