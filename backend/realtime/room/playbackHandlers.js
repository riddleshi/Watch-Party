const {
  sendRoomError,
  serializeRoomUpdate,
} = require('./state');
const {
  MAX_PLAYLIST_ITEMS,
  appendVideoHistory,
  initialPlaybackState,
  roomPlaybackStates,
} = require('./playbackState');
const { VIDEO_ID_PATTERN } = require('../../utils/youtube');

const PLAYBACK_COMMANDS = ['play', 'pause', 'seek', 'select'];

// Registered from connection.registerRoomHandlers; Socket.IO payloads are processed by the handlers below.

// Bound to playback:command, playlist:change, room:controls, and playback:request events.
function registerPlaybackHandlers(context) {
  const { socket } = context;
  socket.on('playback:command', (command = {}) => handlePlaybackCommand(context, command));
  socket.on('playlist:change', (change = {}) => handlePlaylistChange(context, change));
  socket.on('room:controls', (payload = {}) => handleControlsChange(context, payload));
  socket.on('playback:request', () => sendPlaybackSnapshot(context));
}

// Called by handlePlaybackCommand before persistence; rejects unsupported commands and out-of-range seeks.
function createPlaybackCommandState(current, command) {
  if (!PLAYBACK_COMMANDS.includes(command.type)) {
    return { error: 'That playback action is not supported.' };
  }

  let videoId = current.videoId;
  let position = command.position;
  if (command.type === 'select') {
    if (
      typeof command.videoId !== 'string' ||
      !current.playlist.some((item) => item.videoId === command.videoId)
    ) {
      return { error: 'Choose a video from the room playlist.' };
    }
    videoId = command.videoId;
    position = 0;
  }
  if (!videoId) return { error: 'Add a video before controlling playback.' };
  if (
    command.type !== 'select' &&
    (!Number.isFinite(position) || position < 0 || position > 86400)
  ) {
    return { error: 'The requested video position is invalid.' };
  }

  return {
    state: {
      ...current,
      videoId,
      position,
      isPlaying: command.type === 'play'
        ? true
        : command.type === 'pause'
          ? false
          : typeof command.isPlaying === 'boolean'
            ? command.isPlaying
            : current.isPlaying,
      updatedAt: Date.now(),
    },
  };
}

// Bound to playback:command; uses state.serializeRoomUpdate and savePlaybackState for ordered writes.
async function handlePlaybackCommand(context, command) {
  const { socket, room, role, roomCode } = context;
  try {
    await serializeRoomUpdate(roomCode, async () => {
      const current = roomPlaybackStates.get(roomCode) ?? initialPlaybackState(room);
      if (current.controlsLocked && role !== 'host') {
        socket.emit('room:error', { message: 'Playback controls are locked by the host.' });
        return;
      }
      const result = createPlaybackCommandState(current, command);
      if (result.error) {
        socket.emit('room:error', { message: result.error });
        return;
      }
      // Persistence completes before memory/broadcast changes, so clients never see an unsaved update.
      await savePlaybackState(context, result.state, command.type);
    });
  } catch (error) {
    sendRoomError(socket, error, 'Could not save the playback change. Please try again.');
  }
}

// Called by handlePlaylistChange; removed entries leave the playlist but remain in videoHistory.
function createPlaylistState(current, change) {
  let playlist = current.playlist;
  let videoId = current.videoId;
  let position = current.position;
  let isPlaying = current.isPlaying;
  let videoHistory = current.videoHistory;

  if (change.type === 'add') {
    if (
      typeof change.videoId !== 'string' ||
      !VIDEO_ID_PATTERN.test(change.videoId) ||
      typeof change.title !== 'string' ||
      change.title.trim().length === 0 ||
      change.title.length > 160
    ) {
      return { error: 'Add a valid YouTube video to the playlist.' };
    }
    if (playlist.some((item) => item.videoId === change.videoId)) return { unchanged: true };
    if (playlist.length >= MAX_PLAYLIST_ITEMS) return { error: 'The playlist is full.' };
    const addedVideo = { videoId: change.videoId, title: change.title.trim() };
    playlist = [...playlist, addedVideo];
    videoHistory = appendVideoHistory(videoHistory, addedVideo);
    if (!videoId) videoId = change.videoId;
  } else if (change.type === 'remove') {
    if (!playlist.some((item) => item.videoId === change.videoId)) return { unchanged: true };
    playlist = playlist.filter((item) => item.videoId !== change.videoId);
    if (videoId === change.videoId) {
      // Removing the active item selects the next remaining item and stops playback at its start.
      videoId = playlist[0]?.videoId ?? null;
      position = 0;
      isPlaying = false;
    }
  } else {
    return { error: 'That playlist action is not supported.' };
  }

  return {
    state: { ...current, playlist, videoHistory, videoId, position, isPlaying, updatedAt: Date.now() },
  };
}

// Bound to playlist:change; rejects viewers and serializes each host change with playback writes.
async function handlePlaylistChange(context, change) {
  const { socket, roomCode, role, room } = context;
  if (role !== 'host') {
    socket.emit('room:error', { message: 'Only the host can edit the playlist.' });
    return;
  }

  try {
    await serializeRoomUpdate(roomCode, async () => {
      const current = roomPlaybackStates.get(roomCode) ?? initialPlaybackState(room);
      const result = createPlaylistState(current, change);
      if (result.error) {
        socket.emit('room:error', { message: result.error });
        return;
      }
      if (result.unchanged) return;
      await savePlaybackState(context, result.state, `playlist-${change.type}`);
    });
  } catch (error) {
    sendRoomError(socket, error, 'Could not save the playlist change. Please try again.');
  }
}

// Bound to room:controls; persists host lock state before broadcasting updated controls to the room.
async function handleControlsChange(context, { locked } = {}) {
  const { socket, roomCode, role, room, updateRoomControls } = context;
  if (role !== 'host' || typeof locked !== 'boolean') {
    socket.emit('room:error', { message: 'Only the host can change playback permissions.' });
    return;
  }

  try {
    await serializeRoomUpdate(roomCode, async () => {
      const playbackControl = locked ? 'host' : 'everyone';
      await updateRoomControls(roomCode, playbackControl, locked);
      const current = roomPlaybackStates.get(roomCode) ?? initialPlaybackState(room);
      const nextState = { ...current, controlsLocked: locked };
      room.playback_control = playbackControl;
      room.is_locked = locked;
      roomPlaybackStates.set(roomCode, nextState);
      broadcastPlaybackUpdate(context, nextState, 'controls');
    });
  } catch (error) {
    sendRoomError(socket, error, 'Could not update playback permissions. Please try again.');
  }
}

// Bound to playback:request ("Jump to host"); sends only the requesting socket a forced current snapshot.
function sendPlaybackSnapshot({ socket, room, roomCode }) {
  const current = roomPlaybackStates.get(roomCode) ?? initialPlaybackState(room);
  socket.emit('playback:update', {
    state: current,
    action: 'resync',
    participantId: null,
    socketId: null,
    serverNow: Date.now(),
    force: true,
  });
}

// Called by command/playlist handlers; awaits the query write, updates the in-memory map, then broadcasts.
async function savePlaybackState(context, nextState, action) {
  const { roomCode, updateRoomPlaybackState } = context;
  await updateRoomPlaybackState(roomCode, {
    videoId: nextState.videoId,
    position: nextState.position,
    isPlaying: nextState.isPlaying,
    updatedAt: nextState.updatedAt,
    playlist: nextState.playlist,
    videoHistory: nextState.videoHistory,
  });
  roomPlaybackStates.set(roomCode, nextState);
  broadcastPlaybackUpdate(context, nextState, action);
}

// Called by savePlaybackState and handleControlsChange to notify every socket with source metadata.
function broadcastPlaybackUpdate({ io, socket, roomCode, participantId }, state, action) {
  io.to(roomCode).emit('playback:update', {
    state,
    action,
    participantId,
    socketId: socket.id,
    serverNow: Date.now(),
  });
}

module.exports = {
  registerPlaybackHandlers,
};
