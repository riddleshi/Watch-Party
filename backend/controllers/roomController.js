const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const db = require('../db/queries');
const {
  VIDEO_ID_PATTERN,
  fetchYouTubeVideoTitle,
  parseYouTubeVideoId,
} = require('../utils/youtube');
const tmdb = require('../utils/tmdb');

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
    ended: [410, 'This room has ended.'],
    locked: [403, 'This watch room is not accepting new participants.'],
    full: [409, 'This watch room is full.'],
    name_taken: [409, 'That display name is already in use in this room.'],
  };
  const [httpStatus, message] = errors[status];
  return res.status(httpStatus).json({ message });
}

function roomMemoryResponse(memory) {
  const hasMovie = memory.mediaType !== 'youtube' && (
    (memory.movieId !== null && memory.movieId !== undefined) ||
    (typeof memory.movieTitle === 'string' && memory.movieTitle.trim().length > 0)
  );
  const hasYouTubeVideo = typeof memory.youtubeVideoId === 'string' &&
    VIDEO_ID_PATTERN.test(memory.youtubeVideoId);
  let storedYouTubeVideos = memory.youtubeVideos;
  if (typeof storedYouTubeVideos === 'string') {
    try {
      storedYouTubeVideos = JSON.parse(storedYouTubeVideos);
    } catch {
      storedYouTubeVideos = [];
    }
  }
  const youtubeVideos = [];
  const seenVideoIds = new Set();
  const videoItems = Array.isArray(storedYouTubeVideos) && storedYouTubeVideos.length > 0
    ? storedYouTubeVideos
    : hasYouTubeVideo
      ? [{ videoId: memory.youtubeVideoId, title: memory.youtubeVideoTitle }]
      : [];
  for (const item of videoItems) {
    if (
      !item ||
      typeof item.videoId !== 'string' ||
      !VIDEO_ID_PATTERN.test(item.videoId) ||
      seenVideoIds.has(item.videoId)
    ) {
      continue;
    }
    seenVideoIds.add(item.videoId);
    youtubeVideos.push({
      videoId: item.videoId,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : null,
      url: `https://www.youtube.com/watch?v=${item.videoId}`,
    });
  }
  return {
    roomCode: memory.roomCode,
    roomName: memory.roomName,
    members: Array.isArray(memory.memberNames) ? memory.memberNames : [],
    endedAt: memory.endedAt,
    mediaType: memory.mediaType ?? null,
    youtubeVideos,
    youtubeVideoTitle: youtubeVideos[0]?.title ?? null,
    youtubeVideoUrl: youtubeVideos[0]?.url ?? null,
    movie: hasMovie
      ? {
        id: memory.movieId ?? null,
        title: memory.movieTitle,
        year: memory.movieYear,
        posterPath: memory.posterPath,
      }
      : null,
  };
}

function getCurrentYouTubeVideoId(room) {
  let playbackState = room.playback_state;
  if (typeof playbackState === 'string') {
    try {
      playbackState = JSON.parse(playbackState);
    } catch {
      playbackState = null;
    }
  }
  if (
    typeof playbackState?.videoId === 'string' &&
    VIDEO_ID_PATTERN.test(playbackState.videoId)
  ) {
    return playbackState.videoId;
  }
  return parseYouTubeVideoId(room.source_url);
}

function getRoomYouTubeVideoHistory(room) {
  let playbackState = room.playback_state;
  if (typeof playbackState === 'string') {
    try {
      playbackState = JSON.parse(playbackState);
    } catch {
      playbackState = null;
    }
  }

  const videos = [];
  const videoIndexes = new Map();
  const remember = (item) => {
    if (!item || typeof item.videoId !== 'string' || !VIDEO_ID_PATTERN.test(item.videoId)) {
      return;
    }
    const title = typeof item.title === 'string' && item.title.trim()
      ? item.title.trim().slice(0, 160)
      : `YouTube video ${item.videoId}`;
    const existingIndex = videoIndexes.get(item.videoId);
    if (existingIndex === undefined) {
      videoIndexes.set(item.videoId, videos.length);
      videos.push({ videoId: item.videoId, title });
    } else if (
      videos[existingIndex].title === `YouTube video ${item.videoId}` &&
      title !== `YouTube video ${item.videoId}`
    ) {
      videos[existingIndex] = { videoId: item.videoId, title };
    }
  };

  if (Array.isArray(playbackState?.videoHistory)) {
    playbackState.videoHistory.forEach(remember);
  }
  if (videos.length === 0) {
    const sourceVideoId = parseYouTubeVideoId(room.source_url);
    if (sourceVideoId) remember({ videoId: sourceVideoId });
  }
  if (Array.isArray(playbackState?.playlist)) {
    playbackState.playlist.forEach(remember);
  }
  if (typeof playbackState?.videoId === 'string') {
    remember({ videoId: playbackState.videoId });
  }
  const sourceVideoId = parseYouTubeVideoId(room.source_url);
  if (sourceVideoId) remember({ videoId: sourceVideoId });
  return videos;
}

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
        isEnded: Boolean(room.ended_at),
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
        isEnded: Boolean(room.ended_at),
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
    if (room.ended_at) return joinFailure(res, 'ended');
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
    if (room.ended_at) return joinFailure(res, 'ended');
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
    if (room.ended_at) return joinFailure(res, 'ended');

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

async function terminateRoom(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This watch room could not be found.' });

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This watch room could not be found.' });
    if (!(await isHostRoom(req, room))) {
      return res.status(403).json({ message: 'Only the host can end this room.' });
    }

    const { addToMemory } = req.body ?? {};
    if (typeof addToMemory !== 'boolean') {
      return res.status(400).json({ message: 'Choose whether to add this room to the memory wall.' });
    }

    if (room.ended_at) {
      const memoryAdded = Boolean(await db.getRoomMemory(roomCode));
      const redirectTo = memoryAdded
        ? `/memory-wall?room=${encodeURIComponent(roomCode)}`
        : '/memory-wall';
      return res.status(200).json({
        roomCode,
        endedAt: room.ended_at,
        alreadyEnded: true,
        memoryAdded,
        redirectTo,
      });
    }

    let memorySnapshot = null;
    if (addToMemory) {
      const { mediaType } = req.body;
      if (mediaType !== 'movie' && mediaType !== 'youtube') {
        return res.status(400).json({ message: 'Choose either a movie or a YouTube video.' });
      }

      if (mediaType === 'youtube') {
        const videoHistory = getRoomYouTubeVideoHistory(room);
        if (videoHistory.length === 0) {
          return res.status(400).json({ message: 'This room has no saved YouTube video.' });
        }
        const youtubeVideos = await Promise.all(videoHistory.map(async (video) => {
          const fetchedTitle = await fetchYouTubeVideoTitle(video.videoId);
          const fallbackTitle = video.title === `YouTube video ${video.videoId}`
            ? null
            : video.title;
          return {
            videoId: video.videoId,
            title: fetchedTitle || fallbackTitle,
          };
        }));
        memorySnapshot = {
          mediaType,
          youtubeVideos,
          youtubeVideoId: youtubeVideos[0].videoId,
          youtubeVideoTitle: youtubeVideos[0].title,
          movieId: null,
          movieTitle: null,
          movieYear: null,
          posterPath: null,
        };
      } else {
        const hasMovieId = Object.hasOwn(req.body, 'movieId');
        const hasMovieTitle = Object.hasOwn(req.body, 'movieTitle');
        const movieId = req.body.movieId;
        const movieTitle = req.body.movieTitle;
        if (hasMovieId === hasMovieTitle || (hasMovieId
          ? !Number.isSafeInteger(movieId) || movieId <= 0
          : typeof movieTitle !== 'string' ||
            movieTitle.trim().length === 0 ||
            movieTitle.trim().length > 100 ||
            /[\u0000-\u001f\u007f]/.test(movieTitle))) {
          return res.status(400).json({ message: 'Choose a movie result or enter a valid movie title.' });
        }
        const movie = hasMovieId
          ? await tmdb.getMovieById(movieId)
          : { id: null, title: movieTitle.trim(), year: null, posterPath: null };
        memorySnapshot = {
          mediaType,
          movieId: movie.id,
          movieTitle: movie.title,
          movieYear: movie.year,
          posterPath: movie.posterPath,
          youtubeVideos: [],
          youtubeVideoId: null,
          youtubeVideoTitle: null,
        };
      }
    }

    const result = await db.endRoom(roomCode, memorySnapshot);
    if (result.status === 'not_found') {
      return res.status(404).json({ message: 'This watch room could not be found.' });
    }
    const memoryAdded = result.status === 'ended'
      ? Boolean(memorySnapshot)
      : Boolean(await db.getRoomMemory(roomCode));
    const redirectTo = memoryAdded
      ? `/memory-wall?room=${encodeURIComponent(roomCode)}`
      : '/memory-wall';
    if (result.status === 'ended') {
      const io = req.app.get('io');
      io.to(roomCode).emit('room:ended', {
        roomCode,
        redirectTo,
      });
      io.in(roomCode).disconnectSockets(true);
    }

    return res.status(200).json({
      roomCode,
      endedAt: result.room.ended_at,
      alreadyEnded: result.status === 'already_ended',
      memoryAdded,
      redirectTo,
    });
  } catch (error) {
    return handleTmdbError(error, res, next);
  }
}

async function getMemories(_req, res, next) {
  try {
    const memories = await db.getPublicMemories();
    return res.status(200).json({
      memories: memories.map(roomMemoryResponse),
    });
  } catch (error) {
    return next(error);
  }
}

async function getRoomMemory(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This room memory could not be found.' });

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This room memory could not be found.' });
    const canEdit = await isHostRoom(req, room);
    const canRead = canEdit || await isRoomMemoryMember(req, roomCode, room);
    if (room.visibility === 'private' && !canRead) {
      return res.status(403).json({ message: 'You do not have access to this room memory.' });
    }

    const memory = await db.getRoomMemory(roomCode);
    if (!memory) return res.status(404).json({ message: 'This room memory could not be found.' });
    return res.status(200).json({
      memory: roomMemoryResponse({
        ...memory,
        youtubeVideoId: memory.youtubeVideoId || getCurrentYouTubeVideoId(room),
      }),
      canEdit,
    });
  } catch (error) {
    return next(error);
  }
}

function isValidMemoryComment(authorName, comment) {
  return (
    typeof authorName === 'string' &&
    authorName.trim().length > 0 &&
    authorName.trim().length <= 50 &&
    !/[\u0000-\u001f\u007f]/.test(authorName) &&
    typeof comment === 'string' &&
    comment.trim().length > 0 &&
    comment.trim().length <= 2000 &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(comment)
  );
}

async function getRoomMemoryComments(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This room memory could not be found.' });

  try {
    const memory = await db.getRoomMemory(roomCode);
    if (!memory) return res.status(404).json({ message: 'This room memory could not be found.' });
    const comments = await db.getRoomMemoryComments(roomCode);
    return res.status(200).json({ comments });
  } catch (error) {
    return next(error);
  }
}

async function addRoomMemoryComment(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This room memory could not be found.' });

  const authorName = req.body?.authorName;
  const comment = req.body?.comment;
  if (!isValidMemoryComment(authorName, comment)) {
    return res.status(400).json({
      message: 'Enter a name of up to 50 characters and a comment of up to 2000 characters.',
    });
  }

  try {
    const memory = await db.getRoomMemory(roomCode);
    if (!memory) return res.status(404).json({ message: 'This room memory could not be found.' });
    const savedComment = await db.addRoomMemoryComment(
      roomCode,
      authorName.trim(),
      comment.trim(),
    );
    if (!savedComment) return res.status(404).json({ message: 'This room memory could not be found.' });
    return res.status(201).json({ comment: savedComment });
  } catch (error) {
    return next(error);
  }
}

async function setRoomMemoryMediaType(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This room memory could not be found.' });
  const mediaType = req.body?.mediaType;
  if (mediaType !== 'movie' && mediaType !== 'youtube') {
    return res.status(400).json({ message: 'Choose either a movie or a YouTube video.' });
  }

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This room memory could not be found.' });
    if (!(await isHostRoom(req, room))) {
      return res.status(403).json({ message: 'Only the host can update this room memory.' });
    }

    const memory = await db.getRoomMemory(roomCode);
    if (!memory) return res.status(404).json({ message: 'This room memory could not be found.' });

    const youtubeVideoId = memory.youtubeVideoId || getCurrentYouTubeVideoId(room);
    let youtubeVideoTitle = null;
    if (mediaType === 'youtube') {
      if (
        typeof youtubeVideoId !== 'string' ||
        !VIDEO_ID_PATTERN.test(youtubeVideoId)
      ) {
        return res.status(400).json({ message: 'This room has no saved YouTube video.' });
      }
      youtubeVideoTitle = memory.youtubeVideoTitle ||
        await fetchYouTubeVideoTitle(youtubeVideoId);
    }

    const updated = await db.setRoomMemoryMediaType(
      roomCode,
      mediaType,
      youtubeVideoId,
      youtubeVideoTitle,
    );
    if (!updated) return res.status(404).json({ message: 'This room memory could not be found.' });

    return res.status(200).json({
      memory: roomMemoryResponse({
        ...memory,
        mediaType,
        youtubeVideoId,
        youtubeVideoTitle,
      }),
    });
  } catch (error) {
    return next(error);
  }
}

function handleTmdbError(error, res, next) {
  if (error instanceof tmdb.TmdbError) {
    return res.status(error.status).json({ message: error.message });
  }
  return next(error);
}

async function movieSearch(req, res, next) {
  const query = typeof req.query?.query === 'string' ? req.query.query.trim() : '';
  if (!query || query.length > 100) {
    return res.status(400).json({ message: 'Enter a movie search term of 1 to 100 characters.' });
  }

  try {
    const movies = await tmdb.searchMovies(query);
    return res.status(200).json({ movies });
  } catch (error) {
    console.error(error);
    console.log(`Error occurred while searching for movies with query: "${query}"`);
    return handleTmdbError(error, res, next);
  }
}

async function setRoomMemoryMovie(req, res, next) {
  const roomCode = normalizeRoomCode(req.params.roomCode);
  if (!roomCode) return res.status(404).json({ message: 'This room memory could not be found.' });
  const movieId = req.body?.movieId;
  const hasManualTitle = Object.hasOwn(req.body ?? {}, 'movieTitle');
  const hasMovieId = Object.hasOwn(req.body ?? {}, 'movieId');
  const movieTitle = req.body?.movieTitle;
  if (hasManualTitle === hasMovieId || (hasManualTitle
    ? typeof movieTitle !== 'string' ||
      movieTitle.trim().length === 0 ||
      movieTitle.trim().length > 100 ||
      /[\u0000-\u001f\u007f]/.test(movieTitle)
    : !Number.isSafeInteger(movieId) || movieId <= 0)) {
    return res.status(400).json({ message: 'Choose a movie result or enter a valid movie title.' });
  }

  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room) return res.status(404).json({ message: 'This room memory could not be found.' });
    if (!(await isHostRoom(req, room))) {
      return res.status(403).json({ message: 'Only the host can update this room memory.' });
    }

    const memory = await db.getRoomMemory(roomCode);
    if (!memory) return res.status(404).json({ message: 'This room memory could not be found.' });
    const movie = hasManualTitle
      ? { id: null, title: movieTitle.trim(), year: null, posterPath: null }
      : await tmdb.getMovieById(movieId);
    const updated = await db.setRoomMemoryMovie(roomCode, movie);
    if (!updated) return res.status(404).json({ message: 'This room memory could not be found.' });
    return res.status(200).json({ movie });
  } catch (error) {
    return handleTmdbError(error, res, next);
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
  createRoom,
  getRoom,
  getRoomLobby,
  getMemories,
  getRoomMemory,
  getRoomMemoryComments,
  addRoomMemoryComment,
  getRoomPreview,
  getRoomJoin,
  movieSearch,
  isHostRoom,
  isValidDisplayName,
  isValidRoomInput,
  joinRoom,
  normalizeRoomCode,
  parseParticipantToken,
  roomResponse,
  setAdmissionLock,
  setRoomMemoryMovie,
  setRoomMemoryMediaType,
  terminateRoom,
};
