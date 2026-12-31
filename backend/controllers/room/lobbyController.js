const bcrypt = require('bcryptjs');
const db = require('../../db/queries');
const {
  VIDEO_ID_PATTERN,
  fetchYouTubeVideoTitle,
  parseYouTubeVideoId,
} = require('../../utils/youtube');
const {
  isHostRoom,
  joinFailure,
  normalizeRoomCode,
  parseParticipantToken,
  roomResponse,
} = require('./helpers');

// Endpoint handlers mounted by routes/roomRouter.js; all database calls go through queries.js.

// Called by getRoomLobby; validates host/participant tokens and activates only an admitted guest.
async function authorizeLobbyParticipant(req, room, roomCode) {
  const hostAuthorized = await isHostRoom(req, room);
  if (hostAuthorized) {
    const hostParticipantId = await db.getRoomHostParticipantId(roomCode);
    if (hostParticipantId) {
      await db.setRoomParticipantActive(roomCode, hostParticipantId, true);
    }
    return { hostAuthorized, participant: null };
  }

  const parsedToken = parseParticipantToken(req.get('x-room-participant-token'));
  const participant = parsedToken
    ? await db.getRoomParticipantById(roomCode, parsedToken.participantId)
    : null;
  if (
    !participant ||
    participant.role !== 'guest' ||
    !(await bcrypt.compare(parsedToken.secret, participant.token_hash ?? ''))
  ) {
    return { status: 'unauthorized' };
  }

  const activation = await db.activateRoomParticipant(roomCode, participant.participant_id);
  if (activation.status !== 'active') return { status: activation.status };
  return { hostAuthorized, participant };
}

// Used by lobbyPlaybackState because PostgreSQL JSONB may arrive as an object or serialized string.
function parsePlaybackState(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

// Called by getRoomLobby to attach display metadata after playback state is safely parsed.
async function lobbyPlaybackState(room) {
  const playbackState = parsePlaybackState(room.playback_state);
  const currentVideoId = typeof playbackState?.videoId === 'string' &&
    VIDEO_ID_PATTERN.test(playbackState.videoId)
    ? playbackState.videoId
    : parseYouTubeVideoId(room.source_url);
  const videoTitle = currentVideoId
    ? await fetchYouTubeVideoTitle(currentVideoId)
    : null;
  return {
    ...(playbackState && typeof playbackState === 'object' && !Array.isArray(playbackState)
      ? playbackState
      : {}),
    videoTitle,
  };
}

// Mounted at GET /room/:roomCode/lobby; authorization precedes participant/playback data retrieval.
async function getRoomLobby(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This watch room could not be found.' });

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });
    if (room.ended_at) return joinFailure(res, 'ended');

    const access = await authorizeLobbyParticipant(req, room, roomCode);
    if (access.status === 'unauthorized') {
      return res.status(401).json({ message: 'Join this room before viewing its lobby.' });
    }
    if (access.status) return joinFailure(res, access.status);

    const participants = await db.getRoomParticipants(roomCode);
    const playbackState = await lobbyPlaybackState(room);
    return res.status(200).json({
      room: roomResponse(room, {
        isHost: access.hostAuthorized,
        join: access.participant ? { displayName: access.participant.display_name } : null,
      }),
      participants: participants.map((item) => ({
        participantId: item.participant_id,
        displayName: item.display_name,
        role: item.role,
        joinedAt: item.joined_at,
      })),
      playbackState,
    });
  } catch (error) {
    return next(error);
  }
}

// Mounted at PATCH /room/:roomCode/admission-lock; verifies host before persisting the join lock.
async function setAdmissionLock(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This watch room could not be found.' });
  if (typeof req.body?.locked !== 'boolean') {
    return res.status(400).json({ message: 'Choose whether the room should accept new participants.' });
  }

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });
    if (room.ended_at) return joinFailure(res, 'ended');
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
  getRoomLobby,
  setAdmissionLock,
};
