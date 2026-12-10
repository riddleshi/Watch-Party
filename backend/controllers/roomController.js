const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const db = require('../db/queries');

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
    });

    return res.status(201).json({ roomCode, hostToken });
  } catch (error) {
    return next(error);
  }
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
    isHost,
    isJoined: isHost || Boolean(join),
    displayName: isHost ? room.host_name : (join?.displayName ?? null),
  };
}

async function getRoom(req, res, next) {
  try {
    const roomCode = req.params.roomCode.toUpperCase();
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });
    const isHost = await isHostRoom(req, room);
    const join = getRoomJoin(req, roomCode);
    if (room.visibility === 'private' && !isHost && !join) {
      return res.status(403).json({ message: 'Enter the room password to continue.' });
    }
    return res.status(200).json({ room: roomResponse(room, { isHost, join }) });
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

  try {
    const roomCode = req.params.roomCode.toUpperCase();
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });

    if (await isHostRoom(req, room)) {
      return res.status(200).json({ room: roomResponse(room, { isHost: true }) });
    }

    const existingJoin = getRoomJoin(req, roomCode);
    if (existingJoin) {
      return res.status(200).json({ room: roomResponse(room, { join: existingJoin }) });
    }

    const displayName = req.body?.displayName;
    if (!isValidDisplayName(displayName)) {
      return res.status(400).json({ message: 'Enter a display name of 1 to 50 characters.' });
    }

    if (
      room.visibility === 'private' &&
      !(await bcrypt.compare(password ?? '', room.password_hash ?? ''))
    ) {
      return res.status(401).json({ message: 'The room password is incorrect.' });
    }

    const join = {
      participantId: crypto.randomUUID(),
      displayName: displayName.trim(),
    };
    req.session.roomJoins = {
      ...req.session.roomJoins,
      [roomCode]: join,
    };
    await saveSession(req);
    return res.status(200).json({ room: roomResponse(room, { join }) });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createRoom,
  getRoom,
  getRoomJoin,
  isHostRoom,
  isValidDisplayName,
  isValidRoomInput,
  joinRoom,
  roomResponse,
};
