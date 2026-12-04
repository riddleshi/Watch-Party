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
    const passwordHash = visibility === 'private'
      ? await bcrypt.hash(password, 12)
      : null;
    const roomCode = crypto.randomBytes(5).toString('hex').toUpperCase();

    await db.createRoom({
      roomCode,
      name: name.trim(),
      description: description?.trim() || null,
      visibility,
      passwordHash,
      maxParticipants,
      playbackControl,
      sourceType,
      sourceUrl: sourceType === 'link' ? (sourceUrl ?? '') : null,
      hostName: hostName.trim(),
    });

    return res.status(201).json({ roomCode });
  } catch (error) {
    return next(error);
  }
}

function roomResponse(room) {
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
  };
}

async function getRoom(req, res, next) {
  try {
    const room = await db.getRoomByCode(req.params.roomCode.toUpperCase());
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });
    if (room.visibility === 'private') {
      return res.status(403).json({ message: 'Enter the room password to continue.' });
    }
    return res.status(200).json({ room: roomResponse(room) });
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
    const room = await db.getRoomByCode(req.params.roomCode.toUpperCase());
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });
    if (
      room.visibility === 'private' &&
      !(await bcrypt.compare(password ?? '', room.password_hash ?? ''))
    ) {
      return res.status(401).json({ message: 'The room password is incorrect.' });
    }
    return res.status(200).json({ room: roomResponse(room) });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createRoom,
  getRoom,
  isValidRoomInput,
  joinRoom,
  roomResponse,
};
