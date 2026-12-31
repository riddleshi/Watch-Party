const db = require('../../db/queries');
const tmdb = require('../../utils/tmdb');
const {
  VIDEO_ID_PATTERN,
  fetchYouTubeVideoTitle,
} = require('../../utils/youtube');
const {
  handleTmdbError,
  isHostRoom,
  isRoomMemoryMember,
  normalizeRoomCode,
} = require('./helpers');
const {
  getCurrentYouTubeVideoId,
  roomMemoryResponse,
} = require('./memoryHelpers');

// Endpoint handlers mounted by routes/roomRouter.js; shared memory shaping/auth helpers come from helpers.js.

// Mounted at GET /memories; shapes each public database row through memoryHelpers.roomMemoryResponse.
async function getMemories(_req, res, next) {
  try {
    const memories = await db.getPublicMemories();
    return res.status(200).json({ memories: memories.map(roomMemoryResponse) });
  } catch (error) {
    return next(error);
  }
}

// Mounted at GET /room/:roomCode/memory; checks host/guest credentials before returning private memories.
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

// Called by GET/POST comment handlers before querying so invalid text never reaches PostgreSQL.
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

// Mounted at GET /room/:roomCode/comments; comments exist only beneath saved room memories.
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

// Mounted at POST /room/:roomCode/comments; validates then uses the query helper's parent-memory guard.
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

// Mounted at PATCH /room/:roomCode/memory/media; host-only selection updates the existing memory.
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
      const titleResult = await getYouTubeMemoryTitle(
        youtubeVideoId,
        memory.youtubeVideoTitle,
      );
      if (!titleResult.valid) {
        return res.status(400).json({ message: 'This room has no saved YouTube video.' });
      }
      youtubeVideoTitle = titleResult.title;
    }

    const updated = await db.setRoomMemoryMediaType(
      roomCode,
      mediaType,
      youtubeVideoId,
      youtubeVideoTitle,
    );
    if (!updated) return res.status(404).json({ message: 'This room memory could not be found.' });

    return res.status(200).json({
      memory: roomMemoryResponse({ ...memory, mediaType, youtubeVideoId, youtubeVideoTitle }),
    });
  } catch (error) {
    return next(error);
  }
}

// Called only when YouTube is selected; validates the ID before requesting external title metadata.
async function getYouTubeMemoryTitle(videoId, savedTitle) {
  if (typeof videoId !== 'string' || !VIDEO_ID_PATTERN.test(videoId)) {
    return { valid: false, title: null };
  }
  return { valid: true, title: savedTitle || await fetchYouTubeVideoTitle(videoId) };
}

// Mounted at GET /movieSearch; validates query length and translates expected TMDB errors.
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

// Mounted at PATCH /room/:roomCode/memory/movie; host selection is either a TMDB ID or safe manual title.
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

module.exports = {
  addRoomMemoryComment,
  getMemories,
  getRoomMemory,
  getRoomMemoryComments,
  isValidMemoryComment,
  movieSearch,
  setRoomMemoryMediaType,
  setRoomMemoryMovie,
};
