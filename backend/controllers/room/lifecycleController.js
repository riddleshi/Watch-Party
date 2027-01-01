const db = require('../../db/queries');
const tmdb = require('../../utils/tmdb');
const { fetchYouTubeVideoTitle } = require('../../utils/youtube');
const {
  handleTmdbError,
  isHostRoom,
  normalizeRoomCode,
} = require('./helpers');
const { getRoomYouTubeVideoHistory } = require('./memoryHelpers');

// Called by createMemorySnapshot; queries history from memoryHelpers and resolves titles concurrently.
async function createYouTubeMemorySnapshot(room) {
  const videoHistory = getRoomYouTubeVideoHistory(room);
  if (videoHistory.length === 0) {
    return { message: 'This room has no saved YouTube video.' };
  }

  // Resolve titles concurrently, but retain history order for the saved memory response.
  const youtubeVideos = await Promise.all(videoHistory.map(async (video) => {
    const fetchedTitle = await fetchYouTubeVideoTitle(video.videoId);
    const fallbackTitle = video.title === `YouTube video ${video.videoId}`
      ? null
      : video.title;
    return { videoId: video.videoId, title: fetchedTitle || fallbackTitle };
  }));
  return {
    snapshot: {
      mediaType: 'youtube',
      youtubeVideos,
      youtubeVideoId: youtubeVideos[0].videoId,
      youtubeVideoTitle: youtubeVideos[0].title,
      movieId: null,
      movieTitle: null,
      movieYear: null,
      posterPath: null,
    },
  };
}

// Called by createMemorySnapshot when the host selects Movie rather than YouTube.
async function createMovieMemorySnapshot(body) {
  const hasMovieId = Object.hasOwn(body, 'movieId');
  const hasMovieTitle = Object.hasOwn(body, 'movieTitle');
  const movieId = body.movieId;
  const movieTitle = body.movieTitle;
  if (hasMovieId === hasMovieTitle || (hasMovieId
    ? !Number.isSafeInteger(movieId) || movieId <= 0
    : typeof movieTitle !== 'string' ||
      movieTitle.trim().length === 0 ||
      movieTitle.trim().length > 100 ||
      /[\u0000-\u001f\u007f]/.test(movieTitle))) {
    return { message: 'Choose a movie result or enter a valid movie title.' };
  }

  const movie = hasMovieId
    ? await tmdb.getMovieById(movieId)
    : { id: null, title: movieTitle.trim(), year: null, posterPath: null };
  return {
    snapshot: {
      mediaType: 'movie',
      movieId: movie.id,
      movieTitle: movie.title,
      movieYear: movie.year,
      posterPath: movie.posterPath,
      youtubeVideos: [],
      youtubeVideoId: null,
      youtubeVideoTitle: null,
    },
  };
}

// Called by terminateRoom before db.endRoom; external metadata work happens before the DB transaction.
async function createMemorySnapshot(body, room) {
  if (body.mediaType !== 'movie' && body.mediaType !== 'youtube') {
    return { message: 'Choose either a movie or a YouTube video.' };
  }
  return body.mediaType === 'youtube'
    ? createYouTubeMemorySnapshot(room)
    : createMovieMemorySnapshot(body);
}

// Called by terminateRoom for retries, making repeated end requests return a stable redirect/result.
async function alreadyEndedResponse(res, room, roomCode) {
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

// Mounted at POST /room/:roomCode/terminate; verifies host, prepares optional snapshot, then calls db.endRoom.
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
    // The early response avoids a second termination transaction for a completed room.
    if (room.ended_at) return await alreadyEndedResponse(res, room, roomCode);

    let memorySnapshot = null;
    if (addToMemory) {
      const result = await createMemorySnapshot(req.body, room);
      if (result.message) return res.status(400).json({ message: result.message });
      memorySnapshot = result.snapshot;
    }

    // endRoom takes the authoritative lock and handles a concurrent earlier termination.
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
    // Clients are notified only after the query transaction commits successfully.
    if (result.status === 'ended') notifyRoomEnded(req, roomCode, redirectTo);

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

// Called only after db.endRoom commits; broadcasts room:ended and disconnects every socket in that room.
function notifyRoomEnded(req, roomCode, redirectTo) {
  const io = req.app.get('io');
  io.to(roomCode).emit('room:ended', { roomCode, redirectTo });
  io.in(roomCode).disconnectSockets(true);
}

module.exports = {
  terminateRoom,
};
