const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const db = require('../db/queries');
const {
  getRoomJoin,
  parseParticipantToken,
} = require('../controllers/roomController');
const {
  VIDEO_ID_PATTERN,
  parseYouTubeVideoId,
} = require('../utils/youtube');

const MAX_PLAYLIST_ITEMS = 100;
const MAX_CHAT_MESSAGE_LENGTH = 500;
const MAX_CHAT_HISTORY = 100;
const CHAT_RATE_LIMIT = 5;
const CHAT_RATE_WINDOW_MS = 5000;
const DISCONNECT_GRACE_MS = 30000;
const roomParticipants = new Map();
const roomPlaybackStates = new Map();
const roomChatMessages = new Map();
const roomQueues = new Map();
const disconnectTimers = new Map();

function initialPlaybackState(room) {
  let state = room.playback_state;
  if (typeof state === 'string') {
    try {
      state = JSON.parse(state);
    } catch {
      state = null;
    }
  }

  const playlist = Array.isArray(state?.playlist)
    ? state.playlist
      .filter((item) => item && VIDEO_ID_PATTERN.test(item.videoId))
      .slice(0, MAX_PLAYLIST_ITEMS)
      .map((item) => ({
        videoId: item.videoId,
        title: typeof item.title === 'string' ? item.title.slice(0, 160) : `YouTube video ${item.videoId}`,
      }))
    : [];
  let videoId = typeof state?.videoId === 'string' && VIDEO_ID_PATTERN.test(state.videoId)
    ? state.videoId
    : null;

  const initialVideoId = parseYouTubeVideoId(room.source_url);
  if (initialVideoId && !playlist.some((item) => item.videoId === initialVideoId)) {
    playlist.unshift({ videoId: initialVideoId, title: `YouTube video ${initialVideoId}` });
  }
  if (!videoId && initialVideoId) videoId = initialVideoId;
  if (videoId && !playlist.some((item) => item.videoId === videoId)) {
    playlist.unshift({ videoId, title: `YouTube video ${videoId}` });
  }

  let videoHistory = [];
  const rememberVideo = (item) => {
    if (!item || typeof item.videoId !== 'string' || !VIDEO_ID_PATTERN.test(item.videoId)) {
      return;
    }
    const title = typeof item.title === 'string' && item.title.trim()
      ? item.title.trim().slice(0, 160)
      : `YouTube video ${item.videoId}`;
    const existingIndex = videoHistory.findIndex((video) => video.videoId === item.videoId);
    if (existingIndex === -1) {
      videoHistory.push({ videoId: item.videoId, title });
    } else if (
      videoHistory[existingIndex].title === `YouTube video ${item.videoId}` &&
      title !== `YouTube video ${item.videoId}`
    ) {
      videoHistory[existingIndex] = { videoId: item.videoId, title };
    }
  };
  if (Array.isArray(state?.videoHistory)) {
    state.videoHistory.forEach(rememberVideo);
  }
  if (videoHistory.length === 0 && initialVideoId) {
    rememberVideo({ videoId: initialVideoId });
  }
  playlist.forEach(rememberVideo);
  if (videoId) rememberVideo({ videoId });
  if (initialVideoId) rememberVideo({ videoId: initialVideoId });

  return {
    videoId,
    position: Number.isFinite(state?.position) && state.position >= 0 ? state.position : 0,
    isPlaying: Boolean(state?.isPlaying),
    updatedAt: Number.isFinite(state?.updatedAt) ? state.updatedAt : Date.now(),
    playlist,
    videoHistory,
    controlsLocked: Boolean(room.is_locked || room.playback_control === 'host'),
  };
}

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

function listParticipants(roomCode) {
  return [...(roomParticipants.get(roomCode)?.values() ?? [])]
    .map(({ participantId, displayName, role, joinedAt, status }) => ({
      participantId,
      displayName,
      role,
      joinedAt,
      status,
    }))
    .sort((left, right) => (
      Number(right.role === 'host') - Number(left.role === 'host') ||
      left.joinedAt.localeCompare(right.joinedAt)
    ));
}

function serializeRoomUpdate(roomCode, operation) {
  const previous = roomQueues.get(roomCode) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(operation);
  roomQueues.set(roomCode, next);
  return next.finally(() => {
    if (roomQueues.get(roomCode) === next) roomQueues.delete(roomCode);
  });
}

function sendRoomError(socket, error, message) {
  console.error('Watch room realtime operation failed:', error);
  socket.emit('room:error', { message });
}

function installRoomRealtime(io, dependencies = {}) {
  const getRoomByCode = dependencies.getRoomByCode ?? db.getRoomByCode;
  const getRoomParticipantById = dependencies.getRoomParticipantById ?? db.getRoomParticipantById;
  const getRoomHostParticipantId = dependencies.getRoomHostParticipantId ?? db.getRoomHostParticipantId;
  const activateRoomParticipant = dependencies.activateRoomParticipant ?? db.activateRoomParticipant;
  const setRoomParticipantActive = dependencies.setRoomParticipantActive ?? db.setRoomParticipantActive;
  const updateRoomPlaybackState = dependencies.updateRoomPlaybackState ?? db.updateRoomPlaybackState;
  const updateRoomControls = dependencies.updateRoomControls ?? db.updateRoomControls;

  io.use(async (socket, next) => {
    const roomCode = typeof socket.handshake.auth?.roomCode === 'string'
      ? socket.handshake.auth.roomCode.trim().toUpperCase()
      : '';
    if (!/^[A-Z0-9]{5,10}$/.test(roomCode)) {
      return next(new Error('This watch room link is invalid.'));
    }

    try {
      const room = await getRoomByCode(roomCode);
      if (!room) return next(new Error('This watch room could not be found.'));
      if (room.ended_at) return next(new Error('This room has ended.'));

      const session = socket.request.session;
      const hostToken = socket.handshake.auth?.hostToken;
      const host = (
        typeof hostToken === 'string' &&
        hostToken.length <= 128 &&
        typeof room.host_token_hash === 'string' &&
        await bcrypt.compare(hostToken, room.host_token_hash)
      );
      let tokenGuest = null;
      const participantToken = parseParticipantToken(socket.handshake.auth?.participantToken);
      if (participantToken) {
        const candidate = await getRoomParticipantById(roomCode, participantToken.participantId);
        if (
          candidate?.role === 'guest' &&
          await bcrypt.compare(participantToken.secret, candidate.token_hash ?? '')
        ) {
          const activation = await activateRoomParticipant(roomCode, candidate.participant_id);
          if (activation.status !== 'active') {
            const messages = {
              locked: 'This watch room is not accepting new participants.',
              full: 'This watch room is full.',
            };
            return next(new Error(messages[activation.status] || 'Join this room before connecting.'));
          }
          tokenGuest = candidate;
        }
      }
      const sessionGuest = getRoomJoin({ session }, roomCode);
      const guest = tokenGuest ?? sessionGuest;
      if (!host && !guest) {
        return next(new Error('Join this room before connecting.'));
      }
      const hostParticipantId = host
        ? await getRoomHostParticipantId(roomCode)
        : null;

      socket.data.roomCode = roomCode;
      socket.data.room = room;
      socket.data.role = host ? 'host' : 'viewer';
      socket.data.participantId = host
        ? (hostParticipantId ?? `host:${socket.request.sessionID}`)
        : (tokenGuest?.participant_id ?? guest.participantId);
      socket.data.databaseParticipantId = host
        ? hostParticipantId
        : (tokenGuest?.participant_id ?? sessionGuest?.participantId ?? null);
      socket.data.displayName = host
        ? room.host_name
        : (tokenGuest?.display_name ?? guest.displayName);
      return next();
    } catch (error) {
      return next(error);
    }
  });

  io.on('connection', (socket) => {
    const {
      roomCode,
      room,
      participantId,
      displayName,
      role,
      databaseParticipantId,
    } = socket.data;
    let participants = roomParticipants.get(roomCode);
    if (!participants) {
      participants = new Map();
      roomParticipants.set(roomCode, participants);
    }

    const existing = participants.get(participantId);
    if (!existing && participants.size >= room.max_participants) {
      socket.emit('room:error', { message: 'This room is full.' });
      socket.disconnect(true);
      return;
    }

    const timerKey = `${roomCode}:${participantId}`;
    const reconnectTimer = disconnectTimers.get(timerKey);
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      disconnectTimers.delete(timerKey);
    }

    const participant = existing ?? {
      participantId,
      displayName,
      role,
      joinedAt: new Date().toISOString(),
    };
    participant.displayName = displayName;
    participant.role = role;
    participant.status = 'connected';
    participant.socketId = socket.id;
    participants.set(participantId, participant);
    socket.join(roomCode);
    if (databaseParticipantId) {
      setRoomParticipantActive(roomCode, databaseParticipantId, true).catch((error) => {
        sendRoomError(socket, error, 'Could not register your room presence.');
        socket.disconnect(true);
      });
    }

    let playbackState = roomPlaybackStates.get(roomCode);
    if (!playbackState) {
      playbackState = initialPlaybackState(room);
      roomPlaybackStates.set(roomCode, playbackState);
    }

    socket.emit('room:joined', {
      participantId,
      role,
      participants: listParticipants(roomCode),
      chatMessages: roomChatMessages.get(roomCode) ?? [],
      playbackState,
      serverNow: Date.now(),
    });

    if (existing) {
      socket.to(roomCode).emit('participant:event', {
        type: 'reconnected',
        participant: listParticipants(roomCode).find((item) => item.participantId === participantId),
      });
    } else {
      socket.to(roomCode).emit('participant:event', {
        type: 'joined',
        participant: listParticipants(roomCode).find((item) => item.participantId === participantId),
      });
    }
    io.to(roomCode).emit('participants:update', listParticipants(roomCode));

    socket.data.chatSentAt = [];
    socket.on('chat:send', (payload = {}, acknowledge) => {
      const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
      if (!text || text.length > MAX_CHAT_MESSAGE_LENGTH) {
        const message = `Chat messages must contain 1–${MAX_CHAT_MESSAGE_LENGTH} characters.`;
        socket.emit('chat:error', { message });
        if (typeof acknowledge === 'function') acknowledge({ ok: false, message });
        return;
      }

      const now = Date.now();
      socket.data.chatSentAt = socket.data.chatSentAt
        .filter((timestamp) => now - timestamp < CHAT_RATE_WINDOW_MS);
      if (socket.data.chatSentAt.length >= CHAT_RATE_LIMIT) {
        const message = 'You are sending messages too quickly. Please wait a moment.';
        socket.emit('chat:error', { message });
        if (typeof acknowledge === 'function') acknowledge({ ok: false, message });
        return;
      }
      socket.data.chatSentAt.push(now);

      const message = {
        id: crypto.randomUUID(),
        participantId,
        displayName,
        role,
        text,
        sentAt: new Date(now).toISOString(),
      };
      const messages = roomChatMessages.get(roomCode) ?? [];
      messages.push(message);
      if (messages.length > MAX_CHAT_HISTORY) {
        messages.splice(0, messages.length - MAX_CHAT_HISTORY);
      }
      roomChatMessages.set(roomCode, messages);
      io.to(roomCode).emit('chat:message', message);
      if (typeof acknowledge === 'function') acknowledge({ ok: true, id: message.id });
    });

    socket.on('playback:command', async (command = {}) => {
      try {
        await serializeRoomUpdate(roomCode, async () => {
          const current = roomPlaybackStates.get(roomCode) ?? initialPlaybackState(room);
          if (current.controlsLocked && role !== 'host') {
            socket.emit('room:error', { message: 'Playback controls are locked by the host.' });
            return;
          }

          if (!['play', 'pause', 'seek', 'select'].includes(command.type)) {
            socket.emit('room:error', { message: 'That playback action is not supported.' });
            return;
          }

          let videoId = current.videoId;
          let position = command.position;
          if (command.type === 'select') {
            if (
              typeof command.videoId !== 'string' ||
              !current.playlist.some((item) => item.videoId === command.videoId)
            ) {
              socket.emit('room:error', { message: 'Choose a video from the room playlist.' });
              return;
            }
            videoId = command.videoId;
            position = 0;
          }

          if (!videoId) {
            socket.emit('room:error', { message: 'Add a video before controlling playback.' });
            return;
          }
          if (
            command.type !== 'select' &&
            (!Number.isFinite(position) || position < 0 || position > 86400)
          ) {
            socket.emit('room:error', { message: 'The requested video position is invalid.' });
            return;
          }

          const nextState = {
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
          };
          await updateRoomPlaybackState(roomCode, {
            videoId: nextState.videoId,
            position: nextState.position,
            isPlaying: nextState.isPlaying,
            updatedAt: nextState.updatedAt,
            playlist: nextState.playlist,
            videoHistory: nextState.videoHistory,
          });
          roomPlaybackStates.set(roomCode, nextState);
          io.to(roomCode).emit('playback:update', {
            state: nextState,
            action: command.type,
            participantId,
            socketId: socket.id,
            serverNow: Date.now(),
          });
        });
      } catch (error) {
        sendRoomError(socket, error, 'Could not save the playback change. Please try again.');
      }
    });

    socket.on('playlist:change', async (change = {}) => {
      if (role !== 'host') {
        socket.emit('room:error', { message: 'Only the host can edit the playlist.' });
        return;
      }
      try {
        await serializeRoomUpdate(roomCode, async () => {
          const current = roomPlaybackStates.get(roomCode) ?? initialPlaybackState(room);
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
              socket.emit('room:error', { message: 'Add a valid YouTube video to the playlist.' });
              return;
            }
            if (playlist.some((item) => item.videoId === change.videoId)) return;
            if (playlist.length >= MAX_PLAYLIST_ITEMS) {
              socket.emit('room:error', { message: 'The playlist is full.' });
              return;
            }
            const addedVideo = {
              videoId: change.videoId,
              title: change.title.trim(),
            };
            playlist = [...playlist, addedVideo];
            videoHistory = appendVideoHistory(videoHistory, addedVideo);
            if (!videoId) videoId = change.videoId;
          } else if (change.type === 'remove') {
            if (!playlist.some((item) => item.videoId === change.videoId)) return;
            playlist = playlist.filter((item) => item.videoId !== change.videoId);
            if (videoId === change.videoId) {
              videoId = playlist[0]?.videoId ?? null;
              position = 0;
              isPlaying = false;
            }
          } else {
            socket.emit('room:error', { message: 'That playlist action is not supported.' });
            return;
          }

          const nextState = {
            ...current,
            playlist,
            videoHistory,
            videoId,
            position,
            isPlaying,
            updatedAt: Date.now(),
          };
          await updateRoomPlaybackState(roomCode, {
            videoId: nextState.videoId,
            position: nextState.position,
            isPlaying: nextState.isPlaying,
            updatedAt: nextState.updatedAt,
            playlist: nextState.playlist,
            videoHistory: nextState.videoHistory,
          });
          roomPlaybackStates.set(roomCode, nextState);
          io.to(roomCode).emit('playback:update', {
            state: nextState,
            action: `playlist-${change.type}`,
            participantId,
            socketId: socket.id,
            serverNow: Date.now(),
          });
        });
      } catch (error) {
        sendRoomError(socket, error, 'Could not save the playlist change. Please try again.');
      }
    });

    socket.on('room:controls', async ({ locked } = {}) => {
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
          io.to(roomCode).emit('playback:update', {
            state: nextState,
            action: 'controls',
            participantId,
            socketId: socket.id,
            serverNow: Date.now(),
          });
        });
      } catch (error) {
        sendRoomError(socket, error, 'Could not update playback permissions. Please try again.');
      }
    });

    socket.on('playback:request', () => {
      const current = roomPlaybackStates.get(roomCode) ?? initialPlaybackState(room);
      socket.emit('playback:update', {
        state: current,
        action: 'resync',
        participantId: null,
        socketId: null,
        serverNow: Date.now(),
        force: true,
      });
    });

    socket.on('room:leave', async (acknowledge) => {
      const current = participants.get(participantId);
      if (current?.socketId === socket.id) {
        const timer = disconnectTimers.get(timerKey);
        if (timer) clearTimeout(timer);
        disconnectTimers.delete(timerKey);
        participants.delete(participantId);
        io.to(roomCode).emit('participant:event', {
          type: 'left',
          participant: {
            participantId,
            displayName: current.displayName,
            role: current.role,
            joinedAt: current.joinedAt,
            status: 'disconnected',
          },
        });
        io.to(roomCode).emit('participants:update', listParticipants(roomCode));
        if (participants.size === 0) {
          roomParticipants.delete(roomCode);
          roomPlaybackStates.delete(roomCode);
          roomChatMessages.delete(roomCode);
        }
      }
      if (databaseParticipantId) {
        try {
          await setRoomParticipantActive(roomCode, databaseParticipantId, false);
        } catch (error) {
          sendRoomError(socket, error, 'Could not update your room presence.');
          if (typeof acknowledge === 'function') acknowledge({ ok: false });
          return;
        }
      }
      socket.leave(roomCode);
      if (typeof acknowledge === 'function') acknowledge({ ok: true });
    });

    socket.on('disconnect', () => {
      const current = participants.get(participantId);
      if (!current || current.socketId !== socket.id) return;

      current.status = 'reconnecting';
      delete current.socketId;
      io.to(roomCode).emit('participants:update', listParticipants(roomCode));
      const timer = setTimeout(() => {
        disconnectTimers.delete(timerKey);
        const latest = participants.get(participantId);
        if (!latest || latest.status !== 'reconnecting') return;
        participants.delete(participantId);
        if (databaseParticipantId) {
          setRoomParticipantActive(roomCode, databaseParticipantId, false).catch((error) => {
            sendRoomError(socket, error, 'Could not update your room presence.');
          });
        }
        io.to(roomCode).emit('participant:event', {
          type: 'left',
          participant: {
            participantId,
            displayName: latest.displayName,
            role: latest.role,
            joinedAt: latest.joinedAt,
            status: 'disconnected',
          },
        });
        io.to(roomCode).emit('participants:update', listParticipants(roomCode));
        if (participants.size === 0) {
          roomParticipants.delete(roomCode);
          roomPlaybackStates.delete(roomCode);
          roomChatMessages.delete(roomCode);
        }
      }, DISCONNECT_GRACE_MS);
      timer.unref();
      disconnectTimers.set(timerKey, timer);
    });
  });
}

module.exports = {
  initialPlaybackState,
  installRoomRealtime,
  parseYouTubeVideoId,
};
