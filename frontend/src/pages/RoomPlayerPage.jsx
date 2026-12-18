import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import { API_URL, apiRequest } from '../api.js';
import { parseYouTubeVideo } from '../utils/youtube.js';
import {
  applyYouTubePlaybackState,
  getYouTubePlaybackIntent,
  reconcileYouTubePlayback,
} from '../utils/youtubePlayback.js';
import { saveRecentRoom } from '../utils/recentRoom.js';

const YOUTUBE_PLAYER_ERRORS = {
  2: 'YouTube rejected the video ID as invalid.',
  5: 'YouTube could not play this video with the HTML5 player.',
  100: 'This YouTube video is unavailable, private, or has been removed.',
  101: 'The video owner does not allow playback in embedded players.',
  150: 'The video owner does not allow playback in embedded players.',
  153: 'YouTube did not receive the page referrer needed to identify this player.',
};

let youtubeApiPromise;

function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (youtubeApiPromise) return youtubeApiPromise;

  youtubeApiPromise = new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      youtubeApiPromise = undefined;
      reject(new Error('YouTube player did not load. Check your connection and try again.'));
    }, 15000);
    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previousReady?.();
      window.clearTimeout(timeout);
      resolve(window.YT);
    };

    let script = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!script) {
      script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        youtubeApiPromise = undefined;
        reject(new Error('YouTube player could not load.'));
      };
      document.head.appendChild(script);
    }
  });

  return youtubeApiPromise;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

function formatJoinedTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Just now'
    : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatChatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function PlayerIcon({ name }) {
  if (name === 'play') {
    return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m8 5 11 7-11 7z" /></svg>;
  }
  if (name === 'pause') {
    return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 5h4v14H7zM15 5h4v14h-4z" /></svg>;
  }
  if (name === 'volume') {
    return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M16 9a5 5 0 0 1 0 6M18 6a9 9 0 0 1 0 12" /></svg>;
  }
  if (name === 'mute') {
    return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6" /></svg>;
  }
  if (name === 'fullscreen') {
    return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4" /></svg>;
  }
  if (name === 'link') {
    return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.1 0l3-3A5 5 0 0 0 13 2.9l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.1 0l-3 3A5 5 0 0 0 11 21.1l1.7-1.7" /></svg>;
  }
  if (name === 'sync') {
    return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.6 9A7 7 0 0 1 18 6l2 2M4 16l2 2a7 7 0 0 0 12.4-3" /></svg>;
  }
  return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>;
}

export function RoomPlayerPage() {
  const { roomCode = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const hostStorageKey = `watch-party.host.${roomCode}`;
  const participantStorageKey = `watch-party.participant.${roomCode}`;
  const [hostToken, setHostToken] = useState(
    () => location.state?.hostToken || sessionStorage.getItem(hostStorageKey) || '',
  );
  const [participantToken, setParticipantToken] = useState(
    () => sessionStorage.getItem(participantStorageKey) || '',
  );
  const [room, setRoom] = useState(location.state?.room ?? null);
  const [roomError, setRoomError] = useState('');
  const [roomEnded, setRoomEnded] = useState(false);
  const [isEndingRoom, setIsEndingRoom] = useState(false);
  const [role, setRole] = useState('viewer');
  const [socketStatus, setSocketStatus] = useState('connecting');
  const [participants, setParticipants] = useState([]);
  const [bathroomState, setBathroomState] = useState({
    pendingRequest: null,
    activeBreak: null,
  });
  const [chatMessages, setChatMessages] = useState([]);
  const [chatDraft, setChatDraft] = useState('');
  const [chatError, setChatError] = useState('');
  const [playlist, setPlaylist] = useState([]);
  const [currentVideoId, setCurrentVideoId] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [videoError, setVideoError] = useState('');
  const [isLocked, setIsLocked] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(70);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isReady, setIsReady] = useState(false);
  const [playerError, setPlayerError] = useState('');
  const [panelOpen, setPanelOpen] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [syncStatus, setSyncStatus] = useState('Connecting…');
  const [toasts, setToasts] = useState([]);
  const [shareMessage, setShareMessage] = useState('');
  const [playbackRevision, setPlaybackRevision] = useState(0);
  const playerMountRef = useRef(null);
  const playerRef = useRef(null);
  const chatListRef = useRef(null);
  const playerVolumeRef = useRef(volume);
  const playerFrameRef = useRef(null);
  const socketRef = useRef(null);
  const playbackRef = useRef(null);
  const playbackUpdateRef = useRef({ action: 'resync', force: true });
  const autoplayBlockedRef = useRef(false);
  const roleRef = useRef('viewer');
  const participantIdRef = useRef('');
  const serverOffsetRef = useRef(0);
  const currentVideoIdRef = useRef('');
  const progressTimerRef = useRef(null);
  const syncTimerRef = useRef(null);
  const seekTimerRef = useRef(null);
  const toastSequenceRef = useRef(0);

  const isHost = role === 'host';
  const isJoined = room?.isJoined === true;
  const canControlPlayback = isHost || !isLocked;

  useEffect(() => {
    setHostToken(
      location.state?.hostToken || sessionStorage.getItem(hostStorageKey) || '',
    );
  }, [hostStorageKey, location.state?.hostToken]);

  useEffect(() => {
    setParticipantToken(sessionStorage.getItem(participantStorageKey) || '');
  }, [participantStorageKey]);

  const addToast = useCallback((message, kind = 'notice') => {
    const id = ++toastSequenceRef.current;
    setToasts((current) => [...current, { id, message, kind }].slice(-4));
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 4000);
  }, []);

  const expectedHostPosition = useCallback((state = playbackRef.current) => {
    if (!state) return 0;
    if (!state.isPlaying) return state.position;
    const serverNow = Date.now() + serverOffsetRef.current;
    return Math.max(0, state.position + (serverNow - state.updatedAt) / 1000);
  }, []);

  const applyPlaybackState = useCallback((state, action, force = false) => {
    const player = playerRef.current;
    if (!player || !state?.videoId || !isReady) return;
    const target = expectedHostPosition(state);
    applyYouTubePlaybackState(
      player,
      state,
      currentVideoIdRef,
      target,
      action,
      force,
    );
  }, [expectedHostPosition, isReady]);
  playerVolumeRef.current = volume;

  useEffect(() => {
    let active = true;
    if (location.state?.room?.isHost && hostToken) {
      sessionStorage.setItem(hostStorageKey, hostToken);
      setRoom({ ...location.state.room, isHost: true, isJoined: true });
      setRole('host');
      setIsLocked(Boolean(
        location.state.room.isLocked ||
        location.state.room.playbackControl === 'host',
      ));
      return () => {
        active = false;
      };
    }

    const roomRequest = participantToken
      ? apiRequest(`/room/${encodeURIComponent(roomCode)}/lobby`, {
        headers: { 'X-Room-Participant-Token': participantToken },
      })
      : apiRequest(`/room/${encodeURIComponent(roomCode)}`, {
        headers: hostToken ? { 'X-Room-Host-Token': hostToken } : {},
      }).then((result) => ({ ...result, participants: null, playbackState: null }));
    roomRequest
      .then(({ room: roomDetails, participants: lobbyParticipants, playbackState }) => {
        if (!active) return;
        if (!roomDetails.isJoined) {
          navigate(`/roomPreview/${encodeURIComponent(roomCode)}`, { replace: true });
          return;
        }
        setRoom(roomDetails);
        setRole(roomDetails.isHost ? 'host' : 'viewer');
        if (Array.isArray(lobbyParticipants)) {
          setParticipants(lobbyParticipants.map((participant) => ({
            ...participant,
            status: 'connected',
          })));
        }
        if (playbackState) {
          playbackRef.current = playbackState;
          setPlaylist(Array.isArray(playbackState.playlist) ? playbackState.playlist : []);
          setCurrentVideoId(playbackState.videoId ?? '');
          setIsPlaying(Boolean(playbackState.isPlaying));
        }
        if (roomDetails.isJoined) {
          setIsLocked(Boolean(
            roomDetails.isLocked ||
            roomDetails.playbackControl === 'host',
          ));
        }
      })
      .catch((error) => {
        if (!active) return;
        if (error.status === 410) {
          setRoomEnded(true);
          return;
        }
        if ([401, 403, 404, 409].includes(error.status)) {
          navigate(`/roomPreview/${encodeURIComponent(roomCode)}`, { replace: true });
        } else {
          setRoomError(error.message);
        }
      });

    return () => {
      active = false;
    };
  }, [hostStorageKey, hostToken, location.state, navigate, participantToken, roomCode]);

  useEffect(() => {
    if (!room || !isJoined) return undefined;
    const socket = io(API_URL, {
      autoConnect: false,
      withCredentials: true,
      auth: { roomCode, hostToken, participantToken },
      reconnection: true,
    });
    socketRef.current = socket;
    setSocketStatus('connecting');
    setSyncStatus('Connecting…');

    socket.on('connect', () => {
      setSocketStatus('connected');
      setRoomError('');
    });
    socket.on('disconnect', () => {
      setSocketStatus('reconnecting');
      setSyncStatus('Connecting…');
    });
    socket.on('connect_error', (error) => {
      setSocketStatus('disconnected');
      if (/room has ended/i.test(error.message || '')) {
        setRoomEnded(true);
        return;
      }
      setRoomError(error.message || 'Could not connect to this watch room.');
    });
    socket.on('room:ended', () => {
      navigate(`/memory-wall?room=${encodeURIComponent(roomCode)}`, { replace: true });
    });
    socket.on('room:joined', (data) => {
      roleRef.current = data.role;
      setRole(data.role);
      participantIdRef.current = data.participantId;
      try {
        saveRecentRoom(sessionStorage, {
          roomCode,
          name: room?.name,
          role: data.role,
        });
      } catch (error) {
        setRoomError(
          error instanceof Error
            ? `Room connected, but its rejoin shortcut could not be saved: ${error.message}`
            : 'Room connected, but its rejoin shortcut could not be saved.',
        );
      }
      setRoom((current) => current && ({
        ...current,
        isHost: data.role === 'host',
        isJoined: true,
      }));
      setParticipants(data.participants);
      setBathroomState(data.bathroomState || { pendingRequest: null, activeBreak: null });
      setChatMessages(Array.isArray(data.chatMessages) ? data.chatMessages : []);
      setChatError('');
      setIsLocked(Boolean(data.playbackState.controlsLocked));
      playbackRef.current = data.playbackState;
      playbackUpdateRef.current = { action: 'resync', force: true };
      serverOffsetRef.current = data.serverNow - Date.now();
      setPlaylist(data.playbackState.playlist);
      setCurrentVideoId(data.playbackState.videoId ?? '');
      setIsPlaying(Boolean(data.playbackState.isPlaying));
      setSyncStatus(data.role === 'host' ? 'Host playback' : 'In sync');
      setPlaybackRevision((revision) => revision + 1);
    });
    socket.on('participants:update', setParticipants);
    socket.on('bathroom:state', (state) => {
      setBathroomState({
        pendingRequest: state.pendingRequest ?? null,
        activeBreak: state.activeBreak ?? null,
      });
      if (state.notice) addToast(state.notice, 'notice');
    });
    socket.on('bathroom:error', ({ message }) => {
      addToast(message || 'The bathroom break action could not be completed.', 'error');
    });
    socket.on('chat:message', (message) => {
      setChatMessages((current) => (
        current.some((item) => item.id === message.id)
          ? current
          : [...current, message].slice(-100)
      ));
    });
    socket.on('chat:error', ({ message }) => {
      setChatError(message || 'Your message could not be sent.');
    });
    socket.on('participant:event', ({ type, participant }) => {
      if (!participant || participant.participantId === participantIdRef.current) return;
      const messages = {
        joined: `${participant.displayName} joined the room.`,
        reconnected: `${participant.displayName} reconnected.`,
        left: `${participant.displayName} left the room.`,
      };
      if (messages[type]) addToast(messages[type], type === 'left' ? 'leave' : 'join');
    });
    socket.on('playback:update', (update) => {
      const nextState = update.state;
      if (!nextState) return;
      playbackRef.current = nextState;
      autoplayBlockedRef.current = false;
      playbackUpdateRef.current = {
        action: update.action,
        force: Boolean(update.force),
      };
      serverOffsetRef.current = update.serverNow - Date.now();
      setPlaylist(nextState.playlist);
      setIsLocked(Boolean(nextState.controlsLocked));
      setCurrentVideoId(nextState.videoId ?? '');
      setIsPlaying(Boolean(nextState.isPlaying));

      setPlaybackRevision((revision) => revision + 1);
      if (update.action === 'resync' && update.force) {
        setSyncStatus('In sync');
        addToast('Jumped back to the host’s playback position.', 'sync');
      }
    });
    socket.on('room:error', ({ message }) => {
      addToast(message || 'The room action could not be completed.', 'error');
    });
    socket.connect();

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [addToast, hostToken, isJoined, navigate, participantToken, room?.name, roomCode]);

  useEffect(() => {
    const list = chatListRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [chatMessages]);

  useEffect(() => {
    if (!room || !isJoined) return undefined;
    let active = true;

    loadYouTubeApi()
      .then((YT) => {
        if (!active || !playerMountRef.current) return;
        playerRef.current = new YT.Player(playerMountRef.current, {
          height: '100%',
          width: '100%',
          playerVars: {
            controls: 0,
            disablekb: 1,
            fs: 0,
            playsinline: 1,
            rel: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: (event) => {
              setIsReady(true);
              event.target.setVolume(playerVolumeRef.current);
            },
            onStateChange: (event) => {
              const playing = event.data === YT.PlayerState.PLAYING;
              setIsPlaying(playing);
              if (playing) autoplayBlockedRef.current = false;
              if (event.data === YT.PlayerState.ENDED && roleRef.current === 'host') {
                socketRef.current?.emit('playback:command', {
                  type: 'pause',
                  position: playerRef.current?.getDuration?.() ?? 0,
                });
              }
              if (progressTimerRef.current) {
                window.clearInterval(progressTimerRef.current);
                progressTimerRef.current = null;
              }
              if (playing) {
                setPlayerError('');
                progressTimerRef.current = window.setInterval(() => {
                  const player = playerRef.current;
                  if (!player) return;
                  setCurrentTime(player.getCurrentTime() || 0);
                  setDuration(player.getDuration() || 0);
                  const videoData = player.getVideoData?.();
                  if (videoData?.title && videoData.video_id) {
                    setPlaylist((items) => items.map((item) => (
                      item.videoId === videoData.video_id
                        ? { ...item, title: videoData.title }
                        : item
                    )));
                  }
                }, 750);
              }
            },
            onError: (event) => {
              currentVideoIdRef.current = '';
              setPlayerError(
                YOUTUBE_PLAYER_ERRORS[event.data] ??
                `YouTube player reported error code ${event.data}.`,
              );
            },
            onAutoplayBlocked: () => {
              autoplayBlockedRef.current = true;
              setPlayerError(
                'Your browser blocked automatic playback. Press Play on this device to resume.',
              );
            },
          },
        });
      })
      .catch((error) => {
        if (active) setPlayerError(error.message);
      });

    return () => {
      active = false;
      if (progressTimerRef.current) window.clearInterval(progressTimerRef.current);
      currentVideoIdRef.current = '';
      playerRef.current?.destroy();
      playerRef.current = null;
      setIsReady(false);
    };
  }, [isJoined]);

  useEffect(() => {
    const state = playbackRef.current;
    if (!state) return;
    if (!state.videoId) {
      playerRef.current?.stopVideo();
      currentVideoIdRef.current = '';
      return;
    }
    if (!isReady) return;

    const { action, force } = playbackUpdateRef.current;
    applyPlaybackState(state, action, force);
  }, [applyPlaybackState, isReady, playbackRevision]);

  useEffect(() => {
    function updateFullscreenState() {
      setIsFullscreen(document.fullscreenElement === playerFrameRef.current);
    }
    document.addEventListener('fullscreenchange', updateFullscreenState);
    return () => document.removeEventListener('fullscreenchange', updateFullscreenState);
  }, []);

  useEffect(() => {
    if (!isReady || isHost || socketStatus !== 'connected') return undefined;
    syncTimerRef.current = window.setInterval(() => {
      const state = playbackRef.current;
      const player = playerRef.current;
      if (!state?.videoId || !player) {
        setSyncStatus('In sync');
        return;
      }

      if (state.isPlaying && autoplayBlockedRef.current) {
        setSyncStatus('Playback blocked');
        return;
      }

      const correction = reconcileYouTubePlayback(
        player,
        state,
        window.YT?.PlayerState,
        applyPlaybackState,
      );
      if (correction === 'play') {
        setSyncStatus('Syncing…');
        return;
      }
      if (correction === 'pause' || !state.isPlaying) {
        setSyncStatus('In sync');
        return;
      }

      const expected = expectedHostPosition(state);
      const actual = player.getCurrentTime?.() ?? 0;
      const drift = expected - actual;
      if (Math.abs(drift) <= 1.5) {
        setSyncStatus('In sync');
        return;
      }

      const driftDescription = `${drift > 0 ? 'Behind' : 'Ahead'} by ${Math.max(2, Math.round(Math.abs(drift)))}s`;
      setSyncStatus(driftDescription);
      window.setTimeout(() => {
        player.seekTo(expected, true);
        setSyncStatus('Syncing…');
        addToast('Playback drift corrected to match the host.', 'sync');
        window.setTimeout(() => setSyncStatus('In sync'), 900);
      }, 120);
    }, 1000);

    return () => {
      if (syncTimerRef.current) window.clearInterval(syncTimerRef.current);
    };
  }, [addToast, applyPlaybackState, expectedHostPosition, isHost, isReady, socketStatus]);

  useEffect(() => () => {
    if (seekTimerRef.current) window.clearTimeout(seekTimerRef.current);
    if (syncTimerRef.current) window.clearInterval(syncTimerRef.current);
    if (progressTimerRef.current) window.clearInterval(progressTimerRef.current);
  }, []);

  function addVideo(event) {
    event.preventDefault();
    const video = parseYouTubeVideo(videoUrl);
    if (!video) {
      setVideoError('Paste a valid YouTube video link (not a playlist-only link).');
      return;
    }
    socketRef.current?.emit('playlist:change', {
      type: 'add',
      videoId: video.videoId,
      title: video.title,
    });
    setVideoError('');
    setPlayerError('');
    setVideoUrl('');
  }

  function selectVideo(videoId) {
    if (!canControlPlayback) return;
    autoplayBlockedRef.current = false;
    socketRef.current?.emit('playback:command', {
      type: 'select',
      videoId,
      isPlaying: getYouTubePlaybackIntent(
        playerRef.current,
        window.YT?.PlayerState,
        playbackRef.current?.isPlaying ?? isPlaying,
      ),
    });
  }

  function sendChatMessage(event) {
    event.preventDefault();
    const text = chatDraft.trim();
    if (!text) {
      setChatError('Write a message before sending.');
      return;
    }
    if (text.length > 500) {
      setChatError('Messages can be up to 500 characters.');
      return;
    }
    if (!socketRef.current?.connected) {
      setChatError('Chat is unavailable while reconnecting.');
      return;
    }

    setChatError('');
    socketRef.current.emit('chat:send', { text }, (result) => {
      if (!result?.ok) {
        setChatError(result?.message || 'Your message could not be sent.');
        return;
      }
      setChatDraft((current) => (current === text ? '' : current));
    });
  }

  function requestBathroomBreak() {
    if (!socketRef.current?.connected) return;
    socketRef.current.emit('bathroom:request');
  }

  function voteOnBathroomBreak(vote) {
    const request = bathroomState.pendingRequest;
    if (!request || !socketRef.current?.connected) return;
    socketRef.current.emit('bathroom:vote', {
      requestId: request.requestId,
      vote,
    });
  }

  function endBathroomBreak() {
    if (!socketRef.current?.connected) return;
    socketRef.current.emit('bathroom:end-break');
  }

  function removeVideo(videoId) {
    if (!isHost) return;
    socketRef.current?.emit('playlist:change', { type: 'remove', videoId });
  }

  function sendPlaybackCommand(type, position) {
    const player = playerRef.current;
    if (!canControlPlayback || !player || !socketRef.current?.connected) return;
    const targetPosition = position ?? player.getCurrentTime?.() ?? 0;
    const playbackIntent = type === 'seek'
      ? getYouTubePlaybackIntent(
        player,
        window.YT?.PlayerState,
        playbackRef.current?.isPlaying ?? isPlaying,
      )
      : undefined;
    if (type === 'play' || type === 'seek') autoplayBlockedRef.current = false;

    // Update the local playback state immediately for better responsiveness
    //huh but this doesnt work because the server is not broadcasting the updated playback state to all participants. I need to make sure that when a user plays or pauses the video, the server updates the playback state and broadcasts it to all connected clients so that everyone stays in sync.
    // to do that, I need to edit the server code to handle the playback command events correctly and update the playback state accordingly. I also need to make sure that the client code listens for the updated playback state and applies it to the YouTube player. This way, when a user plays or pauses the video, all participants will see the same playback state and stay in sync.
    //so i need to edit the file named
    if (type === 'play') {
      setIsPlaying(true);
      player.playVideo();
    } else if (type === 'pause') {
      setIsPlaying(false);
      player.pauseVideo();
    } else if (type === 'seek') {
      player.seekTo(targetPosition, true);
      setCurrentTime(targetPosition);
    }
    socketRef.current.emit('playback:command', {
      type,
      position: targetPosition,
      //what about play and pause? I need to make sure that when a user plays or pauses the video, the server updates the playback state and broadcasts it to all connected clients so that everyone stays in sync. To do that, I need to edit the server code to handle the playback command events correctly and update the playback state accordingly. I also need to make sure that the client code listens for the updated playback state and applies it to the YouTube player. This way, when a user plays or pauses the video, all participants will see the same playback state and stay in sync.
      ...(type === 'seek' ? { isPlaying: playbackIntent } : {}),
    });
  }

  function togglePlayback() {
    sendPlaybackCommand(isPlaying ? 'pause' : 'play');
  }

  function updateVolume(event) {
    const nextVolume = Number(event.target.value);
    setVolume(nextVolume);
    setIsMuted(nextVolume === 0);
    playerRef.current?.setVolume(nextVolume);
    if (nextVolume > 0) playerRef.current?.unMute();
  }

  function toggleMute() {
    if (isMuted) {
      playerRef.current?.unMute();
      playerRef.current?.setVolume(volume || 70);
      setVolume((current) => current || 70);
      setIsMuted(false);
    } else {
      playerRef.current?.mute();
      setIsMuted(true);
    }
  }

  function seekVideo(event) {
    if (!canControlPlayback || !duration) return;
    const nextTime = Number(event.target.value);
    setCurrentTime(nextTime);
    if (seekTimerRef.current) window.clearTimeout(seekTimerRef.current);
    seekTimerRef.current = window.setTimeout(() => sendPlaybackCommand('seek', nextTime), 180);
  }

  function setPlaybackLock(locked) {
    if (!isHost) return;
    socketRef.current?.emit('room:controls', { locked });
  }

  function jumpToHost() {
    if (!socketRef.current?.connected) return;
    setSyncStatus('Syncing…');
    socketRef.current.emit('playback:request');
  }

  async function copyInviteLink() {
    setShareMessage('');
    const inviteLink = `${window.location.origin}/roomPreview/${encodeURIComponent(roomCode)}`;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard access is unavailable in this browser.');
      }
      await navigator.clipboard.writeText(inviteLink);
      setShareMessage('Invite link copied!');
      addToast('Room invite link copied.', 'notice');
    } catch (error) {
      setShareMessage(
        error instanceof Error ? error.message : 'Could not copy the room invite link.',
      );
    }
  }

  function leaveRoom() {
    const socket = socketRef.current;
    if (!socket?.connected) {
      navigate('/');
      return;
    }
    socket.timeout(1200).emit('room:leave', () => navigate('/'));
  }

  async function endRoom() {
    if (!isHost || !hostToken || isEndingRoom) return;
    const confirmed = window.confirm(
      'End this watch party? Everyone will be sent to its memory page, and nobody will be able to rejoin.',
    );
    if (!confirmed) return;

    setIsEndingRoom(true);
    setRoomError('');
    try {
      await apiRequest(`/room/${encodeURIComponent(roomCode)}/terminate`, {
        method: 'POST',
        headers: { 'X-Room-Host-Token': hostToken },
      });
      navigate(`/memory-wall?room=${encodeURIComponent(roomCode)}`, { replace: true });
    } catch (error) {
      setRoomError(error.message || 'Could not end this room.');
      setIsEndingRoom(false);
    }
  }

  async function toggleFullscreen() {
    if (!playerFrameRef.current) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await playerFrameRef.current.requestFullscreen();
    } catch (error) {
      setPlayerError(error instanceof Error ? error.message : 'Fullscreen is unavailable.');
    }
  }

  if (roomEnded) {
    return (
      <main className="watch-room-status">
        <h1>This room has ended</h1>
        <p>This watch party is over, but you can still view its memory.</p>
        <Link to={`/memory-wall?room=${encodeURIComponent(roomCode)}`}>View room memory</Link>
        <Link to="/">Back to Watch Party</Link>
      </main>
    );
  }

  if (roomError && !room) {
    return (
      <main className="watch-room-status">
        <p role="alert">{roomError}</p>
        <Link to="/">Back to Watch Party</Link>
      </main>
    );
  }

  if (!room) {
    return <main className="watch-room-status">Loading watch room…</main>;
  }
  if (!isJoined) {
    return <Navigate replace to={`/roomPreview/${encodeURIComponent(roomCode)}`} />;
  }

  return (
    <main className={`watch-room-page ${panelOpen ? '' : 'watch-room-panel-collapsed'}`}>
      <header className="watch-room-topbar">
        <Link aria-label="Watch Party home" className="watch-room-brand" to="/">
          Watch <span>Party</span>
        </Link>
        <div className="watch-room-heading">
          <h1>{room.name}</h1>
          <span>Room {room.roomCode}</span>
        </div>
        <div className="watch-room-top-actions">
          <span className={`watch-room-connection is-${socketStatus}`}>
            <i aria-hidden="true" />
            {socketStatus === 'connected'
              ? 'Connected'
              : socketStatus === 'reconnecting'
                ? 'Reconnecting…'
                : socketStatus === 'disconnected'
                  ? 'Disconnected'
                  : 'Connecting…'}
          </span>
          <button className="watch-room-share-button" onClick={copyInviteLink} type="button">
            <PlayerIcon name="link" />
            <span>Share invite</span>
          </button>
          {isHost && (
            <button
              className="watch-room-end-button"
              disabled={isEndingRoom || !hostToken}
              onClick={endRoom}
              type="button"
            >
              {isEndingRoom ? 'Ending…' : 'End room'}
            </button>
          )}
          <button className="watch-room-leave-link" onClick={leaveRoom} type="button">Leave room</button>
        </div>
      </header>

      {roomError && <p className="watch-room-inline-error" role="alert">{roomError}</p>}

      {bathroomState.pendingRequest && (
        <section aria-live="polite" className="watch-room-bathroom-vote">
          <div>
            <h2>Bathroom break vote</h2>
            <p>
              {bathroomState.pendingRequest.requesterName} is asking for a break.
              {' '}Approve votes: {
                bathroomState.pendingRequest.votes.filter((vote) => vote.vote === 'approve').length
              }/{bathroomState.pendingRequest.votesRequired}
            </p>
          </div>
          {bathroomState.pendingRequest.requesterId === participantIdRef.current ? (
            <span>Waiting for the room to vote…</span>
          ) : bathroomState.pendingRequest.eligibleVoterIds.includes(participantIdRef.current) ? (
            bathroomState.pendingRequest.votes.some(
              (vote) => vote.participantId === participantIdRef.current,
            ) ? (
              <span>Your vote has been recorded.</span>
            ) : (
              <div className="watch-room-bathroom-vote-actions">
                <button onClick={() => voteOnBathroomBreak('approve')} type="button">Approve</button>
                <button onClick={() => voteOnBathroomBreak('reject')} type="button">Reject</button>
              </div>
            )
          ) : (
            <span>You joined after this vote started.</span>
          )}
        </section>
      )}

      <div className="watch-room-content">
        <section aria-label="Watch room player" className="watch-room-main">
          <div className="watch-room-player-frame" ref={playerFrameRef}>
            <div className="watch-room-youtube-player" ref={playerMountRef} />
            {!currentVideoId && (
              <div className="watch-room-player-empty">
                <span aria-hidden="true" className="watch-room-empty-play">
                  <PlayerIcon name="play" />
                </span>
                <p>Add a YouTube video to start your watch party.</p>
              </div>
            )}
            {playerError && <p className="watch-room-player-error" role="alert">{playerError}</p>}
            <div className="watch-room-player-controls">
              <button
                aria-label={isPlaying ? 'Pause video' : 'Play video'}
                className="watch-room-play-button"
                disabled={!canControlPlayback || !currentVideoId || socketStatus !== 'connected'}
                onClick={togglePlayback}
                type="button"
              >
                <PlayerIcon name={isPlaying ? 'pause' : 'play'} />
              </button>
              <span className="watch-room-time">{formatTime(currentTime)}</span>
              <input
                aria-label="Seek video"
                className="watch-room-seek"
                disabled={!canControlPlayback || !duration || socketStatus !== 'connected'}
                max={duration || 0}
                min="0"
                onChange={seekVideo}
                type="range"
                value={Math.min(currentTime, duration || 0)}
              />
              <span className="watch-room-time">{formatTime(duration)}</span>
              <button
                aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                className="watch-room-icon-button"
                onClick={toggleMute}
                type="button"
              >
                <PlayerIcon name={isMuted ? 'mute' : 'volume'} />
              </button>
              <input
                aria-label="Volume"
                className="watch-room-volume"
                max="100"
                min="0"
                onChange={updateVolume}
                type="range"
                value={isMuted ? 0 : volume}
              />
              <button
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="watch-room-icon-button"
                onClick={toggleFullscreen}
                type="button"
              >
                <PlayerIcon name="fullscreen" />
              </button>
            </div>
          </div>

          <div className="watch-room-under-player">
            <div className="watch-room-control-mode">
              <span className={`watch-room-lock-mark ${isLocked ? 'is-locked' : 'is-open'}`}>
                {isLocked ? 'Locked controls' : 'Everyone can control'}
              </span>
              {isHost ? (
                <button
                  aria-pressed={!isLocked}
                  className="watch-room-permission-button"
                  disabled={socketStatus !== 'connected'}
                  onClick={() => setPlaybackLock(!isLocked)}
                  type="button"
                >
                  {isLocked ? 'Allow anyone to control' : 'Lock viewer controls'}
                </button>
              ) : (
                <span className="watch-room-viewer-note">
                  {isLocked ? 'Only the host can control playback' : 'Playback controls are shared'}
                </span>
              )}
            </div>
            <div className="watch-room-player-actions">
              <button
                className="watch-room-bathroom-request"
                disabled={
                  socketStatus !== 'connected' ||
                  Boolean(bathroomState.pendingRequest) ||
                  Boolean(bathroomState.activeBreak)
                }
                onClick={requestBathroomBreak}
                type="button"
              >
                {bathroomState.pendingRequest
                  ? 'Break vote in progress'
                  : bathroomState.activeBreak
                    ? 'Break in progress'
                    : 'Request bathroom break'}
              </button>
              {!isHost && (
                <button
                  className="watch-room-jump-button"
                  disabled={socketStatus !== 'connected' || !currentVideoId}
                  onClick={jumpToHost}
                  type="button"
                >
                  <PlayerIcon name="sync" />
                  Jump to host
                </button>
              )}
              <span aria-live="polite" className={`watch-room-sync-status status-${syncStatus === 'In sync' ? 'ok' : 'waiting'}`}>
                <i aria-hidden="true" />
                {isHost ? 'Host playback' : syncStatus}
              </span>
              <button
                aria-expanded={panelOpen}
                className="watch-room-panel-toggle"
                onClick={() => setPanelOpen((open) => !open)}
                type="button"
              >
                {panelOpen ? 'Hide side panel' : 'Show side panel'}
              </button>
            </div>
          </div>
          {shareMessage && <p aria-live="polite" className="watch-room-share-message">{shareMessage}</p>}
        </section>

        {panelOpen && (
          <aside aria-label="Room details" className="watch-room-sidebar">
            <section aria-labelledby="participants-heading" className="watch-room-panel-card">
              <div className="watch-room-panel-title">
                <h2 id="participants-heading">Participants</h2>
                <span>{participants.length}/{room.maxParticipants}</span>
              </div>
              <ul className="watch-room-participant-list">
                {participants.map((participant) => (
                  <li key={participant.participantId}>
                    <span className={`watch-room-avatar ${participant.role === 'host' ? '' : 'is-viewer'}`}>
                      {participant.displayName.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="watch-room-participant-copy">
                      <strong>{participant.displayName}</strong>
                      <small>
                        {participant.role === 'host' ? 'Host' : 'Viewer'} · Joined {formatJoinedTime(participant.joinedAt)}
                      </small>
                    </span>
                    <span className={`watch-room-participant-status is-${participant.status}`}>
                      <i aria-hidden="true" />
                      {participant.status === 'connected' ? 'Online' : 'Reconnecting'}
                    </span>
                  </li>
                ))}
                {participants.length === 0 && (
                  <li className="watch-room-empty-participants">Waiting for people to join…</li>
                )}
              </ul>
            </section>

            <section aria-labelledby="room-chat-heading" className="watch-room-panel-card watch-room-chat-card">
              <div className="watch-room-panel-title">
                <h2 id="room-chat-heading">Room chat</h2>
                <span>{chatMessages.length} {chatMessages.length === 1 ? 'message' : 'messages'}</span>
              </div>
              <ol
                aria-live="polite"
                aria-relevant="additions"
                className="watch-room-chat-list"
                ref={chatListRef}
              >
                {chatMessages.map((message) => (
                  <li className="watch-room-chat-message" key={message.id}>
                    <div className="watch-room-chat-message-heading">
                      <strong>{message.displayName}</strong>
                      <span>{message.role === 'host' ? 'Host' : 'Guest'}</span>
                      <time dateTime={message.sentAt}>{formatChatTime(message.sentAt)}</time>
                    </div>
                    <p>{message.text}</p>
                  </li>
                ))}
                {chatMessages.length === 0 && (
                  <li className="watch-room-chat-empty">No messages yet. Say hello!</li>
                )}
              </ol>
              <form className="watch-room-chat-form" onSubmit={sendChatMessage}>
                <label className="sr-only" htmlFor="watch-room-chat-input">Message your room</label>
                <textarea
                  autoComplete="off"
                  disabled={socketStatus !== 'connected'}
                  id="watch-room-chat-input"
                  maxLength={500}
                  onChange={(event) => {
                    setChatDraft(event.target.value);
                    setChatError('');
                  }}
                  placeholder="Write a message..."
                  rows={2}
                  value={chatDraft}
                />
                <button disabled={socketStatus !== 'connected' || !chatDraft.trim()} type="submit">
                  Send
                </button>
              </form>
              {chatError && <p aria-live="polite" className="watch-room-chat-error" role="status">{chatError}</p>}
              <p className="watch-room-chat-hint">Messages are visible to everyone in this room.</p>
            </section>

            <section aria-labelledby="playlist-heading" className="watch-room-panel-card watch-room-playlist-card">
              <div className="watch-room-panel-title">
                <h2 id="playlist-heading">Playlist</h2>
                <span>{playlist.length} {playlist.length === 1 ? 'video' : 'videos'}</span>
              </div>
              <ul className="watch-room-playlist">
                {playlist.map((item, index) => (
                  <li className={item.videoId === currentVideoId ? 'is-current' : ''} key={item.videoId}>
                    <button
                      aria-current={item.videoId === currentVideoId ? 'true' : undefined}
                      className="watch-room-queue-item"
                      disabled={!canControlPlayback || socketStatus !== 'connected'}
                      onClick={() => selectVideo(item.videoId)}
                      type="button"
                    >
                      <span className="watch-room-queue-number">{index + 1}.</span>
                      <span className="watch-room-queue-title">{item.title}</span>
                    </button>
                    {isHost && (
                      <button
                        aria-label={`Remove ${item.title} from playlist`}
                        className="watch-room-remove-video"
                        disabled={socketStatus !== 'connected'}
                        onClick={() => removeVideo(item.videoId)}
                        type="button"
                      >
                        −
                      </button>
                    )}
                  </li>
                ))}
                {playlist.length === 0 && (
                  <li className="watch-room-playlist-empty">Your playlist is empty.</li>
                )}
              </ul>

              {isHost && (
                <form className="watch-room-add-video" onSubmit={addVideo}>
                  <label htmlFor="youtube-video-url">Add a YouTube video</label>
                  <div className="watch-room-add-row">
                    <input
                      autoComplete="url"
                      id="youtube-video-url"
                      onChange={(event) => {
                        setVideoUrl(event.target.value);
                        setVideoError('');
                      }}
                      placeholder="Paste YouTube link"
                      type="url"
                      value={videoUrl}
                    />
                    <button
                      aria-label="Add video to playlist"
                      disabled={socketStatus !== 'connected'}
                      type="submit"
                    >
                      <PlayerIcon name="add" />
                    </button>
                  </div>
                  {videoError && <p className="watch-room-error" role="alert">{videoError}</p>}
                </form>
              )}
            </section>
          </aside>
        )}
      </div>

      <div aria-live="polite" className="watch-room-toast-stack">
        {toasts.map((toast) => (
          <div className={`watch-room-toast is-${toast.kind}`} key={toast.id}>
            {toast.message}
          </div>
        ))}
      </div>
      {bathroomState.activeBreak && (
        <div className="watch-room-bathroom-overlay">
          <section
            aria-labelledby="bathroom-break-title"
            aria-modal="true"
            className="watch-room-bathroom-dialog"
            role="dialog"
          >
            <p className="watch-room-bathroom-eyebrow">Approved by the room</p>
            <h2 id="bathroom-break-title">A Party-pooper went on a bathroom break.</h2>
            <p>{bathroomState.activeBreak.requesterName} will be right back!</p>
            {bathroomState.activeBreak.requesterId === participantIdRef.current && (
              <button onClick={endBathroomBreak} type="button">
                End break
              </button>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
