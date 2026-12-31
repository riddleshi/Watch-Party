const {
  VIDEO_ID_PATTERN,
  parseYouTubeVideoId,
} = require('../../utils/youtube');

const MAX_PLAYLIST_ITEMS = 100;
const roomPlaybackStates = new Map();

// Playback normalization used by playbackHandlers/connection and initialPlaybackState re-exported by roomRealtime.js.

// Called by initialPlaybackState before reading persisted playback values.
function parsePlaybackState(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

// Called by initialPlaybackState to discard malformed persisted playlist entries.
function normalizePlaylist(playlist) {
  return Array.isArray(playlist)
    ? playlist
      .filter((item) => item && typeof item.videoId === 'string' && VIDEO_ID_PATTERN.test(item.videoId))
      .slice(0, MAX_PLAYLIST_ITEMS)
      .map((item) => ({
        videoId: item.videoId,
        title: typeof item.title === 'string'
          ? item.title.slice(0, 160)
          : `YouTube video ${item.videoId}`,
      }))
    : [];
}

// Called while merging playback/history; only upgrades a generated title and never reorders history.
function rememberVideo(history, indexes, item) {
  if (!item || typeof item.videoId !== 'string' || !VIDEO_ID_PATTERN.test(item.videoId)) {
    return;
  }
  const title = typeof item.title === 'string' && item.title.trim()
    ? item.title.trim().slice(0, 160)
    : `YouTube video ${item.videoId}`;
  const existingIndex = indexes.get(item.videoId);
  if (existingIndex === undefined) {
    indexes.set(item.videoId, history.length);
    history.push({ videoId: item.videoId, title });
  } else if (
    history[existingIndex].title === `YouTube video ${item.videoId}` &&
    title !== `YouTube video ${item.videoId}`
  ) {
    history[existingIndex] = { videoId: item.videoId, title };
  }
}

// Called by initialPlaybackState to retain removed videos while appending any missing active/source IDs.
function createVideoHistory(state, playlist, videoId, initialVideoId) {
  const history = [];
  const indexes = new Map();
  if (Array.isArray(state?.videoHistory)) {
    state.videoHistory.forEach((item) => rememberVideo(history, indexes, item));
  }
  if (history.length === 0 && initialVideoId) {
    rememberVideo(history, indexes, { videoId: initialVideoId });
  }
  playlist.forEach((item) => rememberVideo(history, indexes, item));
  if (videoId) rememberVideo(history, indexes, { videoId });
  if (initialVideoId) rememberVideo(history, indexes, { videoId: initialVideoId });
  return history;
}

// Called by connection/playback handlers for first use and exported from roomRealtime.js for compatibility.
function initialPlaybackState(room) {
  const state = parsePlaybackState(room.playback_state);
  const playlist = normalizePlaylist(state?.playlist);
  let videoId = typeof state?.videoId === 'string' && VIDEO_ID_PATTERN.test(state.videoId)
    ? state.videoId
    : null;
  const initialVideoId = parseYouTubeVideoId(room.source_url);

  // Keep the original source playable even when older persisted playlists omitted it.
  if (initialVideoId && !playlist.some((item) => item.videoId === initialVideoId)) {
    playlist.unshift({ videoId: initialVideoId, title: `YouTube video ${initialVideoId}` });
  }
  if (!videoId && initialVideoId) videoId = initialVideoId;
  if (videoId && !playlist.some((item) => item.videoId === videoId)) {
    playlist.unshift({ videoId, title: `YouTube video ${videoId}` });
  }

  return {
    videoId,
    position: Number.isFinite(state?.position) && state.position >= 0 ? state.position : 0,
    isPlaying: Boolean(state?.isPlaying),
    updatedAt: Number.isFinite(state?.updatedAt) ? state.updatedAt : Date.now(),
    playlist,
    videoHistory: createVideoHistory(state, playlist, videoId, initialVideoId),
    controlsLocked: Boolean(room.is_locked || room.playback_control === 'host'),
  };
}

// Called by createPlaylistState when a host adds a video to active playlist/history.
function appendVideoHistory(history, item) {
  const existingIndex = history.findIndex((video) => video.videoId === item.videoId);
  if (existingIndex === -1) return [...history, item];
  if (
    history[existingIndex].title === `YouTube video ${item.videoId}` &&
    item.title !== `YouTube video ${item.videoId}`
  ) {
    return history.map((video, index) => (index === existingIndex ? item : video));
  }
  return history;
}

module.exports = {
  MAX_PLAYLIST_ITEMS,
  appendVideoHistory,
  initialPlaybackState,
  parsePlaybackState,
  roomPlaybackStates,
};
