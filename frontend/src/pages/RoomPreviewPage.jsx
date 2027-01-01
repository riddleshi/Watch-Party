import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { apiRequest } from '../api.js';
import { parseRoomCode } from '../utils/roomCode.js';
import {
  classifyRoomError,
  requestRoomJoin,
  RoomFlowError,
  RoomFlowLoading,
  RoomFlowShell,
} from './RoomFlow.jsx';

// Renders the private invite summary; continuing routes the guest to the password form.
function PrivateRoomPreview({ room, roomCode, navigate }) {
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

// Renders public room details and delegates admission submission to RoomPreviewPage.
function PublicRoomPreview({
  room,
  displayName,
  setDisplayName,
  formError,
  setFormError,
  isJoining,
  onSubmit,
}) {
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
        <form noValidate onSubmit={onSubmit}>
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

// Route screen for safe invite details and public/private admission choices.
export function RoomPreviewPage() {
  const { roomCode: rawRoomCode = '' } = useParams();
  const roomCode = parseRoomCode(rawRoomCode);
  const navigate = useNavigate();
  const [room, setRoom] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [displayName, setDisplayName] = useState('');
  const [formError, setFormError] = useState('');
  const [isJoining, setIsJoining] = useState(false);

  // Loads only the API's safe preview payload; cancellation avoids stale updates after route changes.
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

  // Joins a public room after collecting a display name; requestRoomJoin stores the guest token.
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

  // Stops rendering invite details if the URL or backend state says the room is unavailable.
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

  // Private previews intentionally expose only access details; continue to the password screen.
  if (room.visibility === 'private') {
    return <PrivateRoomPreview navigate={navigate} room={room} roomCode={roomCode} />;
  }

  // Public preview includes room details and a display-name form before issuing a participant token.
  return (
    <PublicRoomPreview
      displayName={displayName}
      formError={formError}
      isJoining={isJoining}
      onSubmit={submitPublicJoin}
      room={room}
      setDisplayName={setDisplayName}
      setFormError={setFormError}
    />
  );
}
