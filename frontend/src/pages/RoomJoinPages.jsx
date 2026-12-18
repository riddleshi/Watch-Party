import { useEffect, useState } from 'react';
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { apiRequest } from '../api.js';
import { parseRoomCode } from '../utils/roomCode.js';
import { parseYouTubeVideo } from '../utils/youtube.js';

function RoomFlowShell({ children }) {
  return (
    <main className="room-flow-page">
      <header className="room-flow-header">
        <Link aria-label="Watch Party home" className="room-flow-brand" to="/">
          Watch <span>Party</span>
        </Link>
        <Link className="room-flow-home-link" to="/">Back to home</Link>
      </header>
      <section className="room-flow-content">{children}</section>
    </main>
  );
}

function RoomFlowLoading({ message = 'Loading room…' }) {
  return (
    <RoomFlowShell>
      <section aria-live="polite" className="room-settings-card room-flow-message">
        {message}
      </section>
    </RoomFlowShell>
  );
}

function RoomFlowError({ kind, message, roomCode }) {
  const errors = {
    'not-found': {
      title: 'Room not found',
      description: 'This invite link does not match an existing room.',
    },
    locked: {
      title: 'This room is locked',
      description: 'The host is not accepting new participants right now.',
    },
    full: {
      title: 'This room is full',
      description: 'There are no participant spots available right now.',
    },
    ended: {
      title: 'This room has ended',
      description: 'The host ended this watch party. You can still view its memory.',
    },
    'not-joined': {
      title: 'Join this room first',
      description: 'Use the room invite and join before opening its lobby.',
    },
    unavailable: {
      title: 'Could not load this room',
      description: 'Please check your connection and try again.',
    },
  };
  const error = errors[kind] ?? errors.unavailable;

  return (
    <RoomFlowShell>
      <section aria-labelledby="room-flow-error-title" className="room-settings-card room-flow-error-card">
        <p className="room-eyebrow">Watch Party</p>
        <h1 id="room-flow-error-title">{error.title}</h1>
        <p>{message || error.description}</p>
        <div className="room-form-actions">
          {kind === 'ended' && roomCode ? (
            <>
              <Link className="room-cancel-link" to="/">Back to home</Link>
              <Link
                className="room-next-button room-button-link"
                to={`/memory-wall?room=${encodeURIComponent(roomCode)}`}
              >
                View room memory
              </Link>
            </>
          ) : (
            <>
              <Link className="room-cancel-link" to={roomCode ? `/roomPreview/${encodeURIComponent(roomCode)}` : '/joinRoom'}>
                {kind === 'not-joined' ? 'Join this room' : 'Try another invite'}
              </Link>
              <Link className="room-next-button room-button-link" to="/">Back to home</Link>
            </>
          )}
        </div>
      </section>
    </RoomFlowShell>
  );
}

function classifyRoomError(error) {
  if (error?.status === 404) return 'not-found';
  if (error?.status === 410) return 'ended';
  if (error?.status === 403) return 'locked';
  if (error?.status === 409 && /full/i.test(error.message)) return 'full';
  return null;
}

function participantTokenKey(roomCode) {
  return `watch-party.participant.${roomCode}`;
}

async function requestRoomJoin(roomCode, displayName, password, inviteToken) {
  const result = await apiRequest(`/room/${encodeURIComponent(roomCode)}/join`, {
    method: 'POST',
    body: JSON.stringify({
      displayName,
      ...(password === undefined ? {} : { password }),
      ...(inviteToken ? { inviteToken } : {}),
    }),
  });
  if (typeof result.participantToken !== 'string' || !result.participantToken) {
    throw new Error('You joined, but your room access token was not returned.');
  }
  sessionStorage.setItem(participantTokenKey(roomCode), result.participantToken);
  return result;
}

function JoinRoomPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const roomCodeParam = searchParams.get('roomCode');
  const roomCode = roomCodeParam ? parseRoomCode(roomCodeParam) : null;
  const inviteToken = searchParams.get('invite') || '';
  const [invite, setInvite] = useState('');
  const [inviteError, setInviteError] = useState('');
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState(null);
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState('');
  const [isJoining, setIsJoining] = useState(false);

  useEffect(() => {
    if (!roomCode) return undefined;
    let active = true;
    apiRequest(`/room/${encodeURIComponent(roomCode)}/preview`)
      .then(({ room }) => {
        if (!active) return;
        if (!room || !['public', 'private'].includes(room.visibility)) {
          throw new Error('The room preview response was invalid.');
        }
        if (room.visibility !== 'private') {
          navigate(`/roomPreview/${encodeURIComponent(roomCode)}`, { replace: true });
          return;
        }
        setPreview(room);
      })
      .catch((error) => {
        if (active) setPreviewError(error);
      });
    return () => {
      active = false;
    };
  }, [navigate, roomCode]);

  if (roomCodeParam && !roomCode) {
    return <RoomFlowError kind="not-found" />;
  }

  if (roomCode && !preview && !previewError) return <RoomFlowLoading />;
  if (previewError) {
    return (
      <RoomFlowError
        kind={classifyRoomError(previewError) || 'unavailable'}
        message={previewError.message}
        roomCode={roomCode}
      />
    );
  }
  if (preview?.isEnded) return <RoomFlowError kind="ended" roomCode={roomCode} />;
  if (preview?.isAdmissionLocked) {
    return <RoomFlowError kind="locked" roomCode={roomCode} />;
  }
  if (preview && preview.participantCount >= preview.maxParticipants) {
    return <RoomFlowError kind="full" roomCode={roomCode} />;
  }

  function openInvite(event) {
    event.preventDefault();
    const parsedCode = parseRoomCode(invite);
    if (!parsedCode) {
      setInviteError('Enter a room code or paste a valid Watch Party invite link.');
      return;
    }
    navigate(`/roomPreview/${encodeURIComponent(parsedCode)}`);
  }

  async function submitPrivateJoin(event) {
    event.preventDefault();
    setFormError('');
    setIsJoining(true);
    try {
      await requestRoomJoin(roomCode, displayName.trim(), password, inviteToken);
      navigate(`/lobby/${encodeURIComponent(roomCode)}`);
    } catch (error) {
      if (error.status === 401 && inviteToken && /sign in/i.test(error.message)) {
        navigate(`/login?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`, { replace: true });
        return;
      }
      const errorKind = classifyRoomError(error);
      if (errorKind) {
        setPreviewError(error);
      } else {
        setFormError(error.message || 'Could not join this room.');
      }
    } finally {
      setIsJoining(false);
    }
  }

  if (!roomCode) {
    return (
      <RoomFlowShell>
        <section aria-labelledby="join-room-title" className="room-settings-card">
          <div className="room-settings-heading">
            <p className="room-eyebrow">Join a watch party</p>
            <h1 id="join-room-title">Enter an invite link</h1>
            <p>Paste the link your host sent you, or enter its room code.</p>
          </div>
          <form noValidate onSubmit={openInvite}>
            <div className="room-field">
              <label htmlFor="room-invite">Invite link or room code</label>
              <input
                autoComplete="url"
                className="room-text-input"
                id="room-invite"
                onChange={(event) => {
                  setInvite(event.target.value);
                  setInviteError('');
                }}
                placeholder="Paste an invite link or enter a code"
                value={invite}
              />
              {inviteError && <p className="room-field-error" role="alert">{inviteError}</p>}
            </div>
            <div className="room-form-actions">
              <Link className="room-cancel-link" to="/">Cancel</Link>
              <button className="room-next-button" type="submit">Find room</button>
            </div>
          </form>
        </section>
      </RoomFlowShell>
    );
  }

  return (
    <RoomFlowShell>
      <section aria-labelledby="private-join-title" className="room-settings-card">
        <div className="room-settings-heading">
          <p className="room-eyebrow">Private room</p>
          <h1 id="private-join-title">{inviteToken ? 'Join your friend’s room' : 'Enter the room password'}</h1>
          <p>{inviteToken
            ? 'This private invite skips the room password. Sign in with the invited account, then add your display name.'
            : 'Add your name and the password shared by the host.'}</p>
        </div>
        <form noValidate onSubmit={submitPrivateJoin}>
          <div className="room-field">
            <label htmlFor="private-display-name">Your display name</label>
            <input
              autoComplete="nickname"
              className="room-text-input"
              id="private-display-name"
              maxLength={50}
              onChange={(event) => setDisplayName(event.target.value)}
              required
              value={displayName}
            />
          </div>
          {!inviteToken && (
            <div className="room-field">
              <label htmlFor="private-room-password">Room password</label>
              <input
                autoComplete="current-password"
                className="room-text-input"
                id="private-room-password"
                maxLength={72}
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
            </div>
          )}
          {formError && <p className="room-field-error" role="alert">{formError}</p>}
          <div className="room-form-actions">
            <Link className="room-cancel-link" to={`/roomPreview/${encodeURIComponent(roomCode)}`}>
              Back
            </Link>
            <button className="room-next-button" disabled={isJoining} type="submit">
              {isJoining ? 'Joining…' : 'Join Room'}
            </button>
          </div>
        </form>
      </section>
    </RoomFlowShell>
  );
}

function RoomPreviewPage() {
  const { roomCode: rawRoomCode = '' } = useParams();
  const roomCode = parseRoomCode(rawRoomCode);
  const navigate = useNavigate();
  const [room, setRoom] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [displayName, setDisplayName] = useState('');
  const [formError, setFormError] = useState('');
  const [isJoining, setIsJoining] = useState(false);

  useEffect(() => {
    if (!roomCode) {
      setLoadError({ status: 404, message: 'This watch room could not be found.' });
      return undefined;
    }
    let active = true;
    apiRequest(`/room/${encodeURIComponent(roomCode)}/preview`)
      .then(({ room: roomPreview }) => {
        if (!active) return;
        if (!roomPreview || !['public', 'private'].includes(roomPreview.visibility)) {
          throw new Error('The room preview response was invalid.');
        }
        setRoom(roomPreview);
      })
      .catch((error) => {
        if (active) setLoadError(error);
      });
    return () => {
      active = false;
    };
  }, [roomCode]);

  async function submitPublicJoin(event) {
    event.preventDefault();
    setFormError('');
    setIsJoining(true);
    try {
      await requestRoomJoin(roomCode, displayName.trim());
      navigate(`/lobby/${encodeURIComponent(roomCode)}`);
    } catch (error) {
      const errorKind = classifyRoomError(error);
      if (errorKind) {
        setLoadError(error);
      } else {
        setFormError(error.message || 'Could not join this room.');
      }
    } finally {
      setIsJoining(false);
    }
  }

  if (!roomCode) return <RoomFlowError kind="not-found" />;
  if (loadError) {
    return (
      <RoomFlowError
        kind={classifyRoomError(loadError) || 'unavailable'}
        message={loadError.message}
        roomCode={roomCode}
      />
    );
  }
  if (!room) return <RoomFlowLoading />;
  if (room.isEnded) return <RoomFlowError kind="ended" roomCode={roomCode} />;
  if (room.isAdmissionLocked) return <RoomFlowError kind="locked" roomCode={roomCode} />;
  if (room.participantCount >= room.maxParticipants) {
    return <RoomFlowError kind="full" roomCode={roomCode} />;
  }

  if (room.visibility === 'private') {
    return (
      <RoomFlowShell>
        <section aria-labelledby="private-room-title" className="room-settings-card">
          <div className="room-settings-heading">
            <span aria-label="Private room" className="room-lock-badge" role="img">
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <rect height="10" rx="2" width="14" x="5" y="10" />
                <path d="M8 10V7a4 4 0 1 1 8 0v3" />
                <circle cx="12" cy="15" r="1" />
              </svg>
              Private room
            </span>
            <h1 id="private-room-title">You’re invited</h1>
            <p>This room is password protected.</p>
          </div>
          <div aria-label={`${room.participantCount} participants in the room`} className="room-participant-count">
            <strong>{room.participantCount}</strong>
            <span>{room.participantCount === 1 ? 'participant inside' : 'participants inside'}</span>
          </div>
          <div className="room-form-actions">
            <Link className="room-cancel-link" to="/">Cancel</Link>
            <button
              className="room-next-button"
              onClick={() => navigate(`/joinRoom?roomCode=${encodeURIComponent(roomCode)}`)}
              type="button"
            >
              Join Room
            </button>
          </div>
        </section>
      </RoomFlowShell>
    );
  }

  return (
    <RoomFlowShell>
      <section aria-labelledby="public-room-title" className="room-settings-card">
        <div className="room-settings-heading">
          <p className="room-eyebrow">Public room · {room.roomCode}</p>
          <h1 id="public-room-title">{room.name}</h1>
          <p>{room.description || 'You have been invited to watch together.'}</p>
        </div>
        <dl className="room-preview-details">
          <div>
            <dt>Video source</dt>
            <dd>{room.sourceType === 'link' ? 'Shared video link' : 'Local video'}</dd>
          </div>
          <div>
            <dt>Participants</dt>
            <dd>{room.participantCount} / {room.maxParticipants}</dd>
          </div>
        </dl>
        <form noValidate onSubmit={submitPublicJoin}>
          <div className="room-field">
            <label htmlFor="public-display-name">Your display name</label>
            <input
              autoComplete="nickname"
              className="room-text-input"
              id="public-display-name"
              maxLength={50}
              onChange={(event) => {
                setDisplayName(event.target.value);
                setFormError('');
              }}
              required
              value={displayName}
            />
            {formError && <p className="room-field-error" role="alert">{formError}</p>}
          </div>
          <div className="room-form-actions">
            <Link className="room-cancel-link" to="/">Cancel</Link>
            <button className="room-next-button" disabled={isJoining} type="submit">
              {isJoining ? 'Joining…' : 'Join Room'}
            </button>
          </div>
        </form>
      </section>
    </RoomFlowShell>
  );
}

function RoomLobbyPage() {
  const { roomCode: rawRoomCode = '' } = useParams();
  const roomCode = parseRoomCode(rawRoomCode);
  const [access, setAccess] = useState(() => {
    if (!roomCode) return { error: 'not-found' };
    try {
      return {
        token: sessionStorage.getItem(participantTokenKey(roomCode)),
      };
    } catch {
      return { error: 'unavailable' };
    }
  });
  const [lobby, setLobby] = useState(null);
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    if (!roomCode || !access.token) return undefined;
    let active = true;
    apiRequest(`/room/${encodeURIComponent(roomCode)}/lobby`, {
      headers: { 'X-Room-Participant-Token': access.token },
    })
      .then((result) => {
      if (!active) return;
      if (!result?.room || !Array.isArray(result.participants)) {
        throw new Error('The room lobby response was invalid.');
      }
      setLobby(result);
      })
      .catch((error) => {
        if (active) setLoadError(error);
      });
    return () => {
      active = false;
    };
  }, [access.token, roomCode]);

  if (access.error) return <RoomFlowError kind={access.error} />;
  if (!access.token) return <Navigate replace to={`/roomPreview/${encodeURIComponent(roomCode)}`} />;
  if (loadError) {
    const kind = loadError.status === 401
      ? 'not-joined'
      : classifyRoomError(loadError) || 'unavailable';
    return <RoomFlowError kind={kind} message={loadError.message} roomCode={roomCode} />;
  }
  if (!lobby) return <RoomFlowLoading message="Getting the room ready…" />;

  const playbackState = lobby.playbackState ?? {};
  const playlist = Array.isArray(playbackState.playlist) ? playbackState.playlist : [];
  const initialVideo = playbackState.videoId
    ? null
    : parseYouTubeVideo(lobby.room.sourceUrl);
  const currentVideo = playlist.find(
    (item) => item.videoId === playbackState.videoId,
  ) || initialVideo;
  const currentVideoId = playbackState.videoId || currentVideo?.videoId || '';
  const videoTitle = playbackState.videoTitle || '';
  const videoLink = currentVideoId
    ? `https://www.youtube.com/watch?v=${currentVideoId}`
    : null;

  return (
    <RoomFlowShell>
      <section aria-labelledby="room-lobby-title" className="room-settings-card room-lobby-card">
        <div className="room-settings-heading">
          <p className="room-eyebrow">You’re in · Room {lobby.room.roomCode}</p>
          <h1 id="room-lobby-title">{lobby.room.name}</h1>
          <p>Here’s who’s inside and what the room is watching.</p>
        </div>
        <div className="room-lobby-grid">
          <section aria-labelledby="lobby-participants-title" className="room-lobby-panel">
            <div className="room-lobby-panel-heading">
              <h2 id="lobby-participants-title">Participants</h2>
              <span>{lobby.participants.length} / {lobby.room.maxParticipants}</span>
            </div>
            <ul className="room-lobby-participants">
              {lobby.participants.map((participant) => (
                <li key={participant.participantId}>
                  <span aria-hidden="true" className="room-lobby-avatar">
                    {participant.displayName.slice(0, 1).toUpperCase()}
                  </span>
                  <span>
                    <strong>{participant.displayName}</strong>
                    <small>{participant.role === 'host' ? 'Host' : 'Guest'}</small>
                  </span>
                </li>
              ))}
              {lobby.participants.length === 0 && (
                <li className="room-lobby-empty">No participants are inside yet.</li>
              )}
            </ul>
          </section>
          <section aria-labelledby="lobby-playing-title" className="room-lobby-panel room-lobby-playing">
            <p className="room-eyebrow">Watching</p>
            {lobby.room.description && (
              <p className="room-lobby-description">{lobby.room.description}</p>
            )}
            <h2 id="lobby-playing-title">
              {videoTitle || (
                videoLink
                  ? <a href={videoLink} rel="noreferrer" target="_blank">{videoLink}</a>
                  : 'No video selected yet'
              )}
            </h2>
          </section>
        </div>
        <div className="room-form-actions">
          <Link className="room-cancel-link" to="/">Back to home</Link>
          <Link className="room-next-button room-button-link" to={`/room/${encodeURIComponent(roomCode)}`}>
            Enter watch room
          </Link>
        </div>
      </section>
    </RoomFlowShell>
  );
}

export {
  JoinRoomPage,
  RoomLobbyPage,
  RoomPreviewPage,
};
