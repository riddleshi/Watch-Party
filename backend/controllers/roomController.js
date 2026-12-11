const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const db = require('../db/queries');
const {
  VIDEO_ID_PATTERN,
  fetchYouTubeVideoTitle,
  parseYouTubeVideoId,
} = require('../utils/youtube');

const ROOM_CODE_PATTERN = /^[A-Z0-9]{5,10}$/;
const PARTICIPANT_TOKEN_PATTERN = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/i;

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

function isValidDisplayName(displayName) {
  return (
    typeof displayName === 'string' &&
    displayName.trim().length > 0 &&
    displayName.trim().length <= 50 &&
    !/[\u0000-\u001f\u007f]/.test(displayName)
  );
}

function normalizeRoomCode(roomCode) {
  if (typeof roomCode !== 'string') return null;
  const normalized = roomCode.trim().toUpperCase();
  return ROOM_CODE_PATTERN.test(normalized) ? normalized : null;
}

function parseParticipantToken(token) {
  if (typeof token !== 'string' || token.length > 128) return null;
  const match = PARTICIPANT_TOKEN_PATTERN.exec(token);
  return match ? { participantId: match[1], secret: match[2] } : null;
}

function createParticipantToken(participantId) {
  const secret = crypto.randomBytes(32).toString('base64url');
  return {
    token: `${participantId}.${secret}`,
    secret,
  };
}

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

function getRoomJoin(req, roomCode) {
  return req.session?.roomJoins?.[roomCode] ?? null;
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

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

function joinFailure(res, status) {
  const errors = {
    not_found: [404, 'This watch room could not be found.'],
    locked: [403, 'This watch room is not accepting new participants.'],
    full: [409, 'This watch room is full.'],
    name_taken: [409, 'That display name is already in use in this room.'],
  };
  const [httpStatus, message] = errors[status];
  return res.status(httpStatus).json({ message });
}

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

async function getRoomPreview(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This watch room could not be found.' });

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });
    const participantCount = await db.countRoomParticipants(roomCode);
    const preview = room.visibility === 'private'
      ? {
        roomCode: room.room_code,
        visibility: room.visibility,
        maxParticipants: room.max_participants,
        isAdmissionLocked: Boolean(room.join_locked),
        participantCount,
      }
      : {
        roomCode: room.room_code,
        name: room.name,
        description: room.description,
        visibility: room.visibility,
        maxParticipants: room.max_participants,
        sourceType: room.source_type,
        isAdmissionLocked: Boolean(room.join_locked),
        participantCount,
      };
    return res.status(200).json({ room: preview });
  } catch (error) {
    return next(error);
  }
}

async function getRoom(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This watch room could not be found.' });

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });
    const isHost = await isHostRoom(req, room);
    const join = getRoomJoin(req, roomCode);
    if (room.visibility === 'private' && !isHost && !join) {
      return res.status(403).json({ message: 'Enter the room password to continue.' });
    }
    const response = roomResponse(room, { isHost, join });
    if (!isHost && !join) {
      response.hostName = null;
      response.sourceUrl = null;
    }
    return res.status(200).json({ room: response });
  } catch (error) {
    return next(error);
  }
}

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
    if (await isHostRoom(req, room)) {
      return res.status(200).json({ room: roomResponse(room, { isHost: true }) });
    }
    const displayName = req.body?.displayName;
    if (!isValidDisplayName(displayName)) {
      return res.status(400).json({ message: 'Enter a display name of 1 to 50 characters.' });
    }

    const existingJoin = getRoomJoin(req, roomCode);
    const existingToken = parseParticipantToken(existingJoin?.participantToken);
    if (
      existingJoin &&
      typeof existingJoin.displayName === 'string' &&
      existingToken &&
      existingJoin.displayName.toLowerCase() === displayName.trim().toLowerCase()
    ) {
      const participant = await db.getRoomParticipantById(roomCode, existingToken.participantId);
      if (
        participant?.role === 'guest' &&
        await bcrypt.compare(existingToken.secret, participant.token_hash ?? '')
      ) {
        return res.status(200).json({
          room: roomResponse(room, { join: existingJoin }),
          participantToken: existingJoin.participantToken,
        });
      }
    }

    if (
      room.visibility === 'private' &&
      !(await bcrypt.compare(password ?? '', room.password_hash ?? ''))
    ) {
      return res.status(401).json({ message: 'The room password is incorrect.' });
    }

    const participantId = crypto.randomUUID();
    const participantToken = createParticipantToken(participantId);
    const tokenHash = await bcrypt.hash(participantToken.secret, 12);
    const result = await db.createRoomParticipant({
      participantId,
      roomCode,
      displayName: displayName.trim(),
      normalizedName: displayName.trim().toLowerCase(),
      tokenHash,
    });
    if (result.status !== 'created') return joinFailure(res, result.status);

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
      await db.deleteRoomParticipant(roomCode, participantId);
      throw error;
    }

    return res.status(200).json({
      room: roomResponse(room, { join }),
      participantToken: participantToken.token,
    });
  } catch (error) {
    return next(error);
  }
}

async function getRoomLobby(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This watch room could not be found.' });

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });

    const hostAuthorized = await isHostRoom(req, room);
    let participant = null;
    if (hostAuthorized) {
      const hostParticipantId = await db.getRoomHostParticipantId(roomCode);
      if (hostParticipantId) {
        await db.setRoomParticipantActive(roomCode, hostParticipantId, true);
      }
    } else {
      const parsedToken = parseParticipantToken(req.get('x-room-participant-token'));
      if (parsedToken) {
        participant = await db.getRoomParticipantById(roomCode, parsedToken.participantId);
        if (
          !participant ||
          participant.role !== 'guest' ||
          !(await bcrypt.compare(parsedToken.secret, participant.token_hash ?? ''))
        ) {
          participant = null;
        }
      }
      if (!participant) {
        return res.status(401).json({ message: 'Join this room before viewing its lobby.' });
      }

      const activation = await db.activateRoomParticipant(roomCode, participant.participant_id);
      if (activation.status !== 'active') return joinFailure(res, activation.status);
    }

    const participants = await db.getRoomParticipants(roomCode);
    let playbackState = room.playback_state;
    if (typeof playbackState === 'string') {
      try {
        playbackState = JSON.parse(playbackState);
      } catch {
        playbackState = null;
      }
    }
    const currentVideoId = typeof playbackState?.videoId === 'string' &&
      VIDEO_ID_PATTERN.test(playbackState.videoId)
      ? playbackState.videoId
      : parseYouTubeVideoId(room.source_url);
    const videoTitle = currentVideoId
      ? await fetchYouTubeVideoTitle(currentVideoId)
      : null;
    const lobbyPlaybackState = {
      ...(playbackState && typeof playbackState === 'object' && !Array.isArray(playbackState)
        ? playbackState
        : {}),
      videoTitle,
    };
    return res.status(200).json({
      room: roomResponse(room, {
        isHost: hostAuthorized,
        join: participant ? { displayName: participant.display_name } : null,
      }),
      participants: participants.map((item) => ({
        participantId: item.participant_id,
        displayName: item.display_name,
        role: item.role,
        joinedAt: item.joined_at,
      })),
      playbackState: lobbyPlaybackState,
    });
  } catch (error) {
    return next(error);
  }
}

async function setAdmissionLock(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This watch room could not be found.' });
  if (typeof req.body?.locked !== 'boolean') {
    return res.status(400).json({ message: 'Choose whether the room should accept new participants.' });
  }

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });
    if (!(await isHostRoom(req, room))) {
      return res.status(403).json({ message: 'Only the host can change room access.' });
    }
    await db.updateRoomAdmissionLock(roomCode, req.body.locked);
    return res.status(200).json({ isAdmissionLocked: req.body.locked });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createRoom,
  getRoom,
  getRoomLobby,
  getRoomPreview,
  getRoomJoin,
  isHostRoom,
  isValidDisplayName,
  isValidRoomInput,
  joinRoom,
  normalizeRoomCode,
  parseParticipantToken,
  roomResponse,
  setAdmissionLock,
};
