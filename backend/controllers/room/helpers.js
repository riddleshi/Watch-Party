const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const db = require('../../db/queries');
const tmdb = require('../../utils/tmdb');

const ROOM_CODE_PATTERN = /^[A-Z0-9]{5,10}$/;
const PARTICIPANT_TOKEN_PATTERN = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/i;

// Called by accessController.createRoom before it hashes credentials or calls db.createRoom.
function isValidRoomInput({
  name,
  description,
  visibility,
  password,
  maxParticipants,
  playbackControl,
  sourceType,
  sourceUrl,
  hostName,
}) {
  // The private password is constrained by bcrypt's 72-byte input limit, not only character count.
  return (
    typeof name === 'string' &&
    name.trim().length > 0 &&
    name.trim().length <= 100 &&
    (description === undefined || typeof description === 'string') &&
    (visibility === 'public' || visibility === 'private') &&
    (visibility !== 'private' || (
      typeof password === 'string' &&
      password.length >= 6 &&
      Buffer.byteLength(password, 'utf8') <= 72
    )) &&
    Number.isInteger(maxParticipants) &&
    maxParticipants >= 2 &&
    maxParticipants <= 10 &&
    (playbackControl === 'host' || playbackControl === 'everyone') &&
    (sourceType === 'laptop' || sourceType === 'link') &&
    (sourceUrl === undefined || typeof sourceUrl === 'string') &&
    typeof hostName === 'string' &&
    hostName.trim().length > 0 &&
    hostName.trim().length <= 255
  );
}

// Called by accessController.joinRoom before a participant name is stored or returned.
function isValidDisplayName(displayName) {
  return (
    typeof displayName === 'string' &&
    displayName.trim().length > 0 &&
    displayName.trim().length <= 50 &&
    !/[\u0000-\u001f\u007f]/.test(displayName)
  );
}

// Imported by access, lobby, lifecycle, and memory controllers to canonicalize route parameters.
function normalizeRoomCode(roomCode) {
  if (typeof roomCode !== 'string') return null;
  const normalized = roomCode.trim().toUpperCase();
  return ROOM_CODE_PATTERN.test(normalized) ? normalized : null;
}

// Imported by access/lobby/memory controllers and realtime authorization before DB hash validation.
function parseParticipantToken(token) {
  if (typeof token !== 'string' || token.length > 128) return null;
  const match = PARTICIPANT_TOKEN_PATTERN.exec(token);
  return match ? { participantId: match[1], secret: match[2] } : null;
}

// Called by accessController.createGuestJoin; the resulting raw token is returned once, never stored.
function createParticipantToken(participantId) {
  const secret = crypto.randomBytes(32).toString('base64url');
  return {
    token: `${participantId}.${secret}`,
    secret,
  };
}

// Imported by access/lobby/memory/lifecycle controllers to verify host-only actions against the stored hash.
async function isHostRoom(req, room) {
  const hostToken = req.get('x-room-host-token');
  if (
    typeof hostToken !== 'string' ||
    hostToken.length > 128 ||
    typeof room.host_token_hash !== 'string' ||
    !hostToken
  ) {
    return false;
  }
  return bcrypt.compare(hostToken, room.host_token_hash);
}

// Imported by accessController and Socket.IO authorization to recover the joined guest from the session.
function getRoomJoin(req, roomCode) {
  return req.session?.roomJoins?.[roomCode] ?? null;
}

// Called by accessController.createGuestJoin before its one-time token is returned to the browser.
function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

// Imported by access and lobby controllers to shape API data without exposing hashes or internal columns.
function roomResponse(room, { isHost = false, join = null } = {}) {
  return {
    roomCode: room.room_code,
    name: room.name,
    description: room.description,
    visibility: room.visibility,
    maxParticipants: room.max_participants,
    playbackControl: room.playback_control,
    sourceType: room.source_type,
    sourceUrl: room.source_url,
    hostName: room.host_name,
    isLocked: room.is_locked,
    isAdmissionLocked: Boolean(room.join_locked),
    isHost,
    isJoined: isHost || Boolean(join),
    displayName: isHost ? room.host_name : (join?.displayName ?? null),
  };
}

// Imported by access/lobby controllers to map query status values to consistent HTTP errors.
function joinFailure(res, status) {
  const errors = {
    not_found: [404, 'This watch room could not be found.'],
    ended: [410, 'This room has ended.'],
    locked: [403, 'This watch room is not accepting new participants.'],
    full: [409, 'This watch room is full.'],
    name_taken: [409, 'That display name is already in use in this room.'],
  };
  const [httpStatus, message] = errors[status];
  return res.status(httpStatus).json({ message });
}

// Called by memoryController.getRoomMemory before returning private saved-room details.
async function isRoomMemoryMember(req, roomCode, room) {
  if (await isHostRoom(req, room)) return true;

  const parsedToken = parseParticipantToken(req.get('x-room-participant-token'));
  if (!parsedToken) return false;
  const participant = await db.getRoomParticipantById(roomCode, parsedToken.participantId);
  return Boolean(
    participant?.role === 'guest' &&
    await bcrypt.compare(parsedToken.secret, participant.token_hash ?? ''),
  );
}

// Imported by memory/lifecycle controllers to preserve service errors and forward unexpected failures.
function handleTmdbError(error, res, next) {
  if (error instanceof tmdb.TmdbError) {
    return res.status(error.status).json({ message: error.message });
  }
  return next(error);
}

module.exports = {
  createParticipantToken,
  getRoomJoin,
  handleTmdbError,
  isHostRoom,
  isRoomMemoryMember,
  isValidDisplayName,
  isValidRoomInput,
  joinFailure,
  normalizeRoomCode,
  parseParticipantToken,
  roomResponse,
  saveSession,
};
