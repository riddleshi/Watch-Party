import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../api.js';
import { parseRoomCode } from '../utils/roomCode.js';
import {
  classifyRoomError,
  requestRoomJoin,
  RoomFlowError,
  RoomFlowLoading,
  RoomFlowShell,
} from './RoomFlow.jsx';

// Renders the generic invite entry form; JoinRoomPage owns validation and navigation.
function InviteCodeForm({ invite, setInvite, inviteError, onSubmit }) {
  return (
    <RoomFlowShell>
      <section aria-labelledby="join-room-title" className="room-settings-card">
        <div className="room-settings-heading">
          <p className="room-eyebrow">Join a watch party</p>
          <h1 id="join-room-title">Enter an invite link</h1>
          <p>Paste the link your host sent you, or enter its room code.</p>
        </div>
        <form noValidate onSubmit={onSubmit}>
          <div className="room-field">
            <label htmlFor="room-invite">Invite link or room code</label>
            <input
              autoComplete="url"
              className="room-text-input"
              id="room-invite"
              onChange={(event) => {
                setInvite(event.target.value);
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

// Renders the private-room credentials form while the page coordinates admission state.
function PrivateRoomJoinForm({
  roomCode,
  displayName,
  setDisplayName,
  password,
  setPassword,
  formError,
  isJoining,
  onSubmit,
}) {
  return (
    <RoomFlowShell>
      <section aria-labelledby="private-join-title" className="room-settings-card">
        <div className="room-settings-heading">
          <p className="room-eyebrow">Private room</p>
          <h1 id="private-join-title">Enter the room password</h1>
          <p>Add your name and the password shared by the host.</p>
        </div>
        <form noValidate onSubmit={onSubmit}>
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
            {formError && <p className="room-field-error" role="alert">{formError}</p>}
          </div>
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

// Route screen for invite-code entry and password-protected guest admission.

//the following function is the main component for the Join Room Page. 
// It handles the logic for joining a room, including validating room codes, 
// fetching room previews, and submitting join requests. 
// It also manages state for form inputs and error messages.

export function JoinRoomPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const roomCodeParam = searchParams.get('roomCode');
  const roomCode = roomCodeParam ? parseRoomCode(roomCodeParam) : null;
  const [invite, setInvite] = useState('');
  const [inviteError, setInviteError] = useState('');
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState(null);
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState('');
  const [isJoining, setIsJoining] = useState(false);

  // Resolves private invite details before showing the password form; public invites use the preview route.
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

  // Handles malformed query-string room codes before attempting a preview request.
  if (roomCodeParam && !roomCode) {
    return <RoomFlowError kind="not-found" />;
  }

  // Shows progress or a route-specific error while resolving a private invite.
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

  // Validates and opens an invite preview rather than joining before room details are shown.
  function openInvite(event) {
    event.preventDefault();
    const parsedCode = parseRoomCode(invite);
    if (!parsedCode) {
      setInviteError('Enter a room code or paste a valid Watch Party invite link.');
      return;
    }
    navigate(`/roomPreview/${encodeURIComponent(parsedCode)}`);
  }

  // Submits private-room credentials, saving the returned token before navigating to the lobby.
  async function submitPrivateJoin(event) {
    event.preventDefault();
    setFormError('');
    setIsJoining(true);
    try {
      await requestRoomJoin(roomCode, displayName.trim(), password);
      navigate(`/lobby/${encodeURIComponent(roomCode)}`);
    } catch (error) {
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

  // Shows invite entry when no code was supplied, otherwise shows the authorized private-room form.
  if (!roomCode) {
    return (
      <InviteCodeForm
        invite={invite}
        inviteError={inviteError}
        onSubmit={openInvite}
        setInvite={(value) => {
          setInvite(value);
          setInviteError('');
        }}
      />
    );
  }

  // This form is reached only after preview confirms the private room is open and has capacity.
  return (
    <PrivateRoomJoinForm
      displayName={displayName}
      formError={formError}
      isJoining={isJoining}
      onSubmit={submitPrivateJoin}
      password={password}
      roomCode={roomCode}
      setDisplayName={setDisplayName}
      setPassword={setPassword}
    />
  );
}
