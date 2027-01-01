import { Link } from 'react-router-dom';
import { apiRequest } from '../api.js';

// Shared room-flow UI/helpers imported by the join, preview, and lobby page modules.

// Provides consistent branding and navigation around every invite/join/lobby screen.
export function RoomFlowShell({ children }) {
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

// Wraps RoomFlowShell with the loading card used while a preview or lobby request is pending.
export function RoomFlowLoading({ message = 'Loading room…' }) {
  return (
    <RoomFlowShell>
      <section aria-live="polite" className="room-settings-card room-flow-message">
        {message}
      </section>
    </RoomFlowShell>
  );
}

// Maps an error kind to consistent recovery guidance and links for the relevant room flow.
export function RoomFlowError({ kind, message, roomCode }) {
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

// Converts API status/message pairs to the display states shared by join and preview pages.
export function classifyRoomError(error) {
  if (error?.status === 404) return 'not-found';
  if (error?.status === 410) return 'ended';
  if (error?.status === 403) return 'locked';
  if (error?.status === 409 && /full/i.test(error.message)) return 'full';
  return null;
}

// Builds the sessionStorage key used to retain a participant token for one room only.
export function participantTokenKey(roomCode) {
  return `watch-party.participant.${roomCode}`;
}

// Joins a room, validates the one-time credential, and saves it for the following lobby request.
export async function requestRoomJoin(roomCode, displayName, password) {
  const result = await apiRequest(`/room/${encodeURIComponent(roomCode)}/join`, {
    method: 'POST',
    body: JSON.stringify({
      displayName,
      ...(password === undefined ? {} : { password }),
    }),
  });
  if (typeof result.participantToken !== 'string' || !result.participantToken) {
    throw new Error('You joined, but your room access token was not returned.');
  }
  // The lobby route needs this room-scoped token; sessionStorage avoids sharing it across browser sessions.
  sessionStorage.setItem(participantTokenKey(roomCode), result.participantToken);
  return result;
}
