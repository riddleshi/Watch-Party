const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const db = require('../../db/queries');
const {
  createParticipantToken,
  getRoomJoin,
  isHostRoom,
  isValidDisplayName,
  isValidRoomInput,
  joinFailure,
  normalizeRoomCode,
  parseParticipantToken,
  roomResponse,
  saveSession,
} = require('./helpers');

// Mounted by roomRouter.createRoom; validates settings, hashes secrets, and returns the host token once.
async function createRoom(req, res, next) {
  const {
    name,
    description,
    visibility,
    password,
    maxParticipants,
    playbackControl,
    sourceType,
    sourceUrl,
    hostName,
  } = req.body ?? {};

  if (!isValidRoomInput({
    name,
    description,
    visibility,
    password,
    maxParticipants,
    playbackControl,
    sourceType,
    sourceUrl,
    hostName,
  })) {
    return res.status(400).json({ message: 'Please check the room settings and try again.' });
  }

  try {
    const hostToken = crypto.randomBytes(32).toString('base64url');
    const passwordHash = visibility === 'private'
      ? await bcrypt.hash(password, 12)
      : null;
    const hostTokenHash = await bcrypt.hash(hostToken, 12);
    const hostParticipantId = crypto.randomUUID();
    const roomCode = crypto.randomBytes(5).toString('hex').toUpperCase();

    // The query helper inserts the room and host participant in one transaction; only its token hash is saved.
    await db.createRoom({
      roomCode,
      name: name.trim(),
      description: description?.trim() || null,
      visibility,
      passwordHash,
      hostTokenHash,
      maxParticipants,
      playbackControl,
      sourceType,
      sourceUrl: sourceType === 'link' ? (sourceUrl ?? '') : null,
      hostName: hostName.trim(),
      hostParticipantId,
    });

    return res.status(201).json({ roomCode, hostToken });
  } catch (error) {
    return next(error);
  }
}

// Called by getRoomPreview; private previews omit name/description/source until admission succeeds.
function roomPreview(room, participantCount) {
  const accessDetails = {
    roomCode: room.room_code,
    visibility: room.visibility,
    maxParticipants: room.max_participants,
    isAdmissionLocked: Boolean(room.join_locked),
    isEnded: Boolean(room.ended_at),
    participantCount,
  };
  return room.visibility === 'private'
    ? accessDetails
    : {
      ...accessDetails,
      name: room.name,
      description: room.description,
      sourceType: room.source_type,
    };
}

// Mounted by roomRouter.getRoomPreview; reads safe room metadata and delegates redaction to roomPreview.
async function getRoomPreview(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This watch room could not be found.' });

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });
    const participantCount = await db.countRoomParticipants(roomCode);
    return res.status(200).json({ room: roomPreview(room, participantCount) });
  } catch (error) {
    return next(error);
  }
}

// Mounted by roomRouter.getRoom; private source/name fields require a host or joined session.
async function getRoom(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This watch room could not be found.' });

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });
    if (room.ended_at) return joinFailure(res, 'ended');
    const isHost = await isHostRoom(req, room);
    const join = getRoomJoin(req, roomCode);
    if (room.visibility === 'private' && !isHost && !join) {
      return res.status(403).json({ message: 'Enter the room password to continue.' });
    }
    const response = roomResponse(room, { isHost, join });
    // A public invitee may inspect the room but must not learn its host name or source URL pre-join.
    if (!isHost && !join) {
      response.hostName = null;
      response.sourceUrl = null;
    }
    return res.status(200).json({ room: response });
  } catch (error) {
    return next(error);
  }
}

// Called by joinRoom so retries reuse a session only when its raw token matches the stored hash.
async function getExistingGuestResponse(req, room, roomCode, displayName) {
  const existingJoin = getRoomJoin(req, roomCode);
  const existingToken = parseParticipantToken(existingJoin?.participantToken);
  if (
    !existingJoin ||
    typeof existingJoin.displayName !== 'string' ||
    !existingToken ||
    existingJoin.displayName.toLowerCase() !== displayName.trim().toLowerCase()
  ) {
    return null;
  }

  const participant = await db.getRoomParticipantById(roomCode, existingToken.participantId);
  if (
    participant?.role !== 'guest' ||
    !(await bcrypt.compare(existingToken.secret, participant.token_hash ?? ''))
  ) {
    return null;
  }
  return {
    room: roomResponse(room, { join: existingJoin }),
    participantToken: existingJoin.participantToken,
  };
}

// Called by joinRoom after admission checks; stores a hash and rolls back if session persistence fails.
async function createGuestJoin(req, room, roomCode, displayName) {
  const participantId = crypto.randomUUID();
  const participantToken = createParticipantToken(participantId);
  const tokenHash = await bcrypt.hash(participantToken.secret, 12);
  // The insert enforces admission lock, participant limit, and normalized-name uniqueness atomically.
  const result = await db.createRoomParticipant({
    participantId,
    roomCode,
    displayName: displayName.trim(),
    normalizedName: displayName.trim().toLowerCase(),
    tokenHash,
  });
  if (result.status !== 'created') return result;

  const join = {
    participantId,
    displayName: displayName.trim(),
    participantToken: participantToken.token,
  };
  req.session.roomJoins = {
    ...req.session.roomJoins,
    [roomCode]: join,
  };
  try {
    await saveSession(req);
  } catch (error) {
    // Without the session, the client would lose the raw token, so undo its now-unusable DB identity.
    await db.deleteRoomParticipant(roomCode, participantId);
    throw error;
  }
  return { status: 'created', join, participantToken: participantToken.token };
}

// Mounted by roomRouter.joinRoom; orders host/rejoin/password checks before the atomic participant insert.
async function joinRoom(req, res, next) {
  const password = req.body?.password;
  if (password !== undefined && (
    typeof password !== 'string' ||
    Buffer.byteLength(password, 'utf8') > 72
  )) {
    return res.status(400).json({ message: 'Enter a valid room password.' });
  }

  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This watch room could not be found.' });

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });
    if (room.ended_at) return joinFailure(res, 'ended');
    if (await isHostRoom(req, room)) {
      return res.status(200).json({ room: roomResponse(room, { isHost: true }) });
    }

    const displayName = req.body?.displayName;
    if (!isValidDisplayName(displayName)) {
      return res.status(400).json({ message: 'Enter a display name of 1 to 50 characters.' });
    }
    const existing = await getExistingGuestResponse(req, room, roomCode, displayName);
    if (existing) return res.status(200).json(existing);

    // Never issue a new guest identity for a private room until its password has been verified.
    if (
      room.visibility === 'private' &&
      !(await bcrypt.compare(password ?? '', room.password_hash ?? ''))
    ) {
      return res.status(401).json({ message: 'The room password is incorrect.' });
    }

    const result = await createGuestJoin(req, room, roomCode, displayName);
    if (result.status !== 'created') return joinFailure(res, result.status);
    return res.status(200).json({
      room: roomResponse(room, { join: result.join }),
      participantToken: result.participantToken,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createRoom,
  getRoom,
  getRoomPreview,
  joinRoom,
};
