const {
  VIDEO_ID_PATTERN,
  parseYouTubeVideoId,
} = require('../../utils/youtube');

// Internal helpers imported by memoryController.js and lifecycleController.js.

// Called for every Memory Wall/API response to filter media and preserve legacy single-video rows.
function roomMemoryResponse(memory) {
  const hasMovie = memory.mediaType !== 'youtube' && (
    (memory.movieId !== null && memory.movieId !== undefined) ||
    (typeof memory.movieTitle === 'string' && memory.movieTitle.trim().length > 0)
  );
  const hasYouTubeVideo = typeof memory.youtubeVideoId === 'string' &&
    VIDEO_ID_PATTERN.test(memory.youtubeVideoId);
  let storedYouTubeVideos = memory.youtubeVideos;

  // PostgreSQL JSONB is normally decoded already, but older/test data may be text.
  if (typeof storedYouTubeVideos === 'string') {
    try {
      storedYouTubeVideos = JSON.parse(storedYouTubeVideos);
    } catch {
      storedYouTubeVideos = [];
    }
  }

  // Fall back to the legacy single-video columns when no history array exists.
  const videoItems = Array.isArray(storedYouTubeVideos) && storedYouTubeVideos.length > 0
    ? storedYouTubeVideos
    : hasYouTubeVideo
      ? [{ videoId: memory.youtubeVideoId, title: memory.youtubeVideoTitle }]
      : [];
  const youtubeVideos = [];
  const seenVideoIds = new Set();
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

// Called by memoryController when an older memory lacks its saved YouTube ID.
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

// Called by lifecycleController.createYouTubeMemorySnapshot to preserve even removed playlist entries.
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
  const indexes = new Map();
  // Internal accumulator preserves the first-seen order while enriching fallback titles later.
  const remember = (item) => {
    if (!item || typeof item.videoId !== 'string' || !VIDEO_ID_PATTERN.test(item.videoId)) {
      return;
    }
    const placeholder = `YouTube video ${item.videoId}`;
    const title = typeof item.title === 'string' && item.title.trim()
      ? item.title.trim().slice(0, 160)
      : placeholder;
    const existingIndex = indexes.get(item.videoId);

    // Keep the first occurrence's position; only replace a generated title with real metadata.
    if (existingIndex === undefined) {
      indexes.set(item.videoId, videos.length);
      videos.push({ videoId: item.videoId, title });
    } else if (videos[existingIndex].title === placeholder && title !== placeholder) {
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

module.exports = {
  getCurrentYouTubeVideoId,
  getRoomYouTubeVideoHistory,
  roomMemoryResponse,
};
