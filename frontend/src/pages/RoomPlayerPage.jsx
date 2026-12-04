import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../api.js';
import { parseYouTubeVideo } from '../utils/youtube.js';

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
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  return `${minutes}:${String(remainingSeconds).padStart(2, '0')}`;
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
  return <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>;
}

export function RoomPlayerPage() {
  const { roomCode = '' } = useParams();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [previewRole, setPreviewRole] = useState(
    searchParams.get('view') === 'host' ? 'host' : 'viewer',
  );
  const [room, setRoom] = useState(location.state?.room ?? null);
  const [playlist, setPlaylist] = useState([]);
  const [currentVideoId, setCurrentVideoId] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [videoError, setVideoError] = useState('');
  const [roomError, setRoomError] = useState('');
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(!location.state?.room);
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
  const playerMountRef = useRef(null);
  const playerRef = useRef(null);
  const playerFrameRef = useRef(null);
  const progressTimerRef = useRef(null);
  const seededPlaylistRef = useRef(false);
  const role = previewRole;
  const canControlPlayback = role === 'host' || !isLocked;
  const currentVideo = playlist.find((item) => item.videoId === currentVideoId);

  useEffect(() => {
    let active = true;
    if (location.state?.room) {
      setRoom(location.state.room);
      setIsLocked(Boolean(
        location.state.room.isLocked ||
        location.state.room.playbackControl === 'host',
      ));
      setIsLoading(false);
      return () => {
        active = false;
      };
    }

    setIsLoading(true);
    apiRequest(`/room/${encodeURIComponent(roomCode)}`)
      .then(({ room: roomDetails }) => {
        if (active) {
          setRoom(roomDetails);
          setIsLocked(Boolean(roomDetails.isLocked || roomDetails.playbackControl === 'host'));
          setNeedsPassword(false);
          setRoomError('');
        }
      })
      .catch((error) => {
        if (!active) return;
        if (error.message === 'Enter the room password to continue.') {
          setNeedsPassword(true);
          setRoomError('');
        } else {
          setRoomError(error.message);
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [location.state, roomCode]);

  useEffect(() => {
    if (!room || seededPlaylistRef.current) return;
    seededPlaylistRef.current = true;
    const initialVideo = room.sourceType === 'link' ? parseYouTubeVideo(room.sourceUrl) : null;
    if (initialVideo) {
      setPlaylist([initialVideo]);
      setCurrentVideoId(initialVideo.videoId);
    } else if (room.sourceType === 'link' && room.sourceUrl) {
      setPlayerError('This player currently supports YouTube video links.');
    }
  }, [room]);

  useEffect(() => {
    if (!room || needsPassword || roomError || !playerMountRef.current) return undefined;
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
              event.target.setVolume(volume);
              if (currentVideoId) event.target.cueVideoById(currentVideoId);
            },
            onStateChange: (event) => {
              const playing = event.data === YT.PlayerState.PLAYING;
              setIsPlaying(playing);
              if (progressTimerRef.current) {
                window.clearInterval(progressTimerRef.current);
                progressTimerRef.current = null;
              }
              if (playing) {
                progressTimerRef.current = window.setInterval(() => {
                  const player = playerRef.current;
                  if (!player) return;
                  setCurrentTime(player.getCurrentTime() || 0);
                  setDuration(player.getDuration() || 0);
                  const title = player.getVideoData()?.title;
                  const playingId = player.getVideoData()?.video_id;
                  if (title && playingId) {
                    setPlaylist((items) => items.map((item) => (
                      item.videoId === playingId ? { ...item, title } : item
                    )));
                  }
                }, 750);
              }
            },
            onError: () => {
              setPlayerError('YouTube could not play this video. It may not allow embedding.');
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
      playerRef.current?.destroy();
      playerRef.current = null;
      setIsReady(false);
    };
  }, [needsPassword, room, roomError]);

  useEffect(() => {
    if (isReady && currentVideoId) {
      playerRef.current?.cueVideoById(currentVideoId);
      setCurrentTime(0);
      setDuration(0);
      setIsPlaying(false);
      setPlayerError('');
    }
  }, [currentVideoId, isReady]);

  useEffect(() => {
    function updateFullscreenState() {
      setIsFullscreen(document.fullscreenElement === playerFrameRef.current);
    }
    document.addEventListener('fullscreenchange', updateFullscreenState);
    return () => document.removeEventListener('fullscreenchange', updateFullscreenState);
  }, []);

  async function submitRoomPassword(event) {
    event.preventDefault();
    setRoomError('');
    setIsLoading(true);
    try {
      const { room: roomDetails } = await apiRequest(
        `/room/${encodeURIComponent(roomCode)}/join`,
        { method: 'POST', body: JSON.stringify({ password }) },
      );
      setRoom(roomDetails);
      setIsLocked(Boolean(roomDetails.isLocked || roomDetails.playbackControl === 'host'));
      setNeedsPassword(false);
      setPassword('');
    } catch (error) {
      setRoomError(error.message);
    } finally {
      setIsLoading(false);
    }
  }

  function addVideo(event) {
    event.preventDefault();
    const video = parseYouTubeVideo(videoUrl);
    if (!video) {
      setVideoError('Paste a valid YouTube video link (not a playlist-only link).');
      return;
    }
    setPlaylist((items) => (
      items.some((item) => item.videoId === video.videoId) ? items : [...items, video]
    ));
    setVideoError('');
    setPlayerError('');
    setVideoUrl('');
    if (!currentVideoId) setCurrentVideoId(video.videoId);
  }

  function selectVideo(videoId) {
    if (!canControlPlayback) return;
    setCurrentVideoId(videoId);
    setPlayerError('');
  }

  function removeVideo(videoId) {
    if (role !== 'host') return;
    setPlaylist((items) => items.filter((item) => item.videoId !== videoId));
    if (currentVideoId === videoId) {
      const nextVideo = playlist.find((item) => item.videoId !== videoId);
      setCurrentVideoId(nextVideo?.videoId ?? '');
      playerRef.current?.stopVideo();
      setIsPlaying(false);
    }
  }

  function togglePlayback() {
    if (!canControlPlayback || !playerRef.current || !currentVideoId) return;
    if (isPlaying) playerRef.current.pauseVideo();
    else playerRef.current.playVideo();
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
    playerRef.current?.seekTo(nextTime, true);
    setCurrentTime(nextTime);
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

  if (isLoading) {
    return <main className="watch-room-status">Loading watch room…</main>;
  }

  if (needsPassword) {
    return (
      <main className="watch-room-gate">
        <form className="watch-room-password-card" onSubmit={submitRoomPassword}>
          <p className="watch-room-eyebrow">Private watch room</p>
          <h1>Enter the room password</h1>
          <label htmlFor="watch-room-password">Room password</label>
          <input
            autoComplete="current-password"
            className="room-text-input"
            id="watch-room-password"
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            value={password}
          />
          {roomError && <p className="watch-room-error" role="alert">{roomError}</p>}
          <button className="watch-room-primary-button" disabled={isLoading} type="submit">
            Join room
          </button>
          <Link className="watch-room-back-link" to="/">Back to Watch Party</Link>
        </form>
      </main>
    );
  }

  if (roomError || !room) {
    return (
      <main className="watch-room-status">
        <p role="alert">{roomError || 'This watch room could not be found.'}</p>
        <Link to="/">Back to Watch Party</Link>
      </main>
    );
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
          <label className="watch-room-preview">
            <span>View as</span>
            <select
              aria-label="Preview room as"
              onChange={(event) => setPreviewRole(event.target.value)}
              value={role}
            >
              <option value="host">Host</option>
              <option value="viewer">Viewer</option>
            </select>
          </label>
          <Link className="watch-room-leave-link" to="/">Leave room</Link>
        </div>
      </header>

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
                disabled={!canControlPlayback || !currentVideoId}
                onClick={togglePlayback}
                type="button"
              >
                <PlayerIcon name={isPlaying ? 'pause' : 'play'} />
              </button>
              <span className="watch-room-time">{formatTime(currentTime)}</span>
              <input
                aria-label="Seek video"
                className="watch-room-seek"
                disabled={!canControlPlayback || !duration}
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
              {role === 'host' && (
                <button
                  aria-pressed={!isLocked}
                  className="watch-room-permission-button"
                  onClick={() => setIsLocked((locked) => !locked)}
                  type="button"
                >
                  {isLocked ? 'Allow anyone to control' : 'Lock viewer controls'}
                </button>
              )}
              {role === 'viewer' && isLocked && (
                <span className="watch-room-viewer-note">Only the host can control playback</span>
              )}
            </div>
            <button
              aria-expanded={panelOpen}
              className="watch-room-panel-toggle"
              onClick={() => setPanelOpen((open) => !open)}
              type="button"
            >
              {panelOpen ? 'Hide side panel' : 'Show side panel'}
            </button>
          </div>
        </section>

        {panelOpen && (
          <aside aria-label="Room details" className="watch-room-sidebar">
            <section aria-labelledby="participants-heading" className="watch-room-panel-card">
              <h2 id="participants-heading">Participants</h2>
              <ul className="watch-room-participant-list">
                <li>
                  <span className="watch-room-avatar">{room.hostName?.slice(0, 1) || 'H'}</span>
                  <span>{room.hostName || 'Host'} <small>Host</small></span>
                  <i aria-label="Online" className="watch-room-online-dot" />
                </li>
                {role === 'viewer' && (
                  <li>
                    <span className="watch-room-avatar is-viewer">Y</span>
                    <span>You <small>Viewer</small></span>
                    <i aria-label="Online" className="watch-room-online-dot" />
                  </li>
                )}
              </ul>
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
                      onClick={() => selectVideo(item.videoId)}
                      type="button"
                    >
                      <span className="watch-room-queue-number">{index + 1}.</span>
                      <span className="watch-room-queue-title">{item.title}</span>
                    </button>
                    {role === 'host' && (
                      <button
                        aria-label={`Remove ${item.title} from playlist`}
                        className="watch-room-remove-video"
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

              {role === 'host' && (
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
                    <button aria-label="Add video to playlist" type="submit">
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
    </main>
  );
}
