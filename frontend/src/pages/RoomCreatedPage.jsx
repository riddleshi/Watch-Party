import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { apiRequest } from '../api.js';

const steps = ['Room Settings', 'Video Source', 'Share'];

export function RoomCreatedPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { settings, source, roomCode, hostToken } = location.state ?? {};
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [isEndingRoom, setIsEndingRoom] = useState(false);
  const [endRoomError, setEndRoomError] = useState('');

  if (!settings || !source || !roomCode || !hostToken) {
    return <Navigate replace to="/create-room" />;
  }

  const shareLink = `${window.location.origin}/roomPreview/${encodeURIComponent(roomCode)}`;
  const sourceLabel = source.sourceType === 'link' ? 'Paste a link' : 'Share from my laptop';

  async function copyShareLink() {
    setCopied(false);
    setCopyError('');
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard access is unavailable in this browser.');
      }
      await navigator.clipboard.writeText(shareLink);
      setCopied(true);
    } catch (error) {
      setCopyError(error instanceof Error ? error.message : 'Could not copy the share link.');
    }
  }

  async function endRoom() {
    if (isEndingRoom) return;
    if (!window.confirm(
      'End this watch party? Everyone will be sent to its memory page, and nobody will be able to rejoin.',
    )) {
      return;
    }

    setIsEndingRoom(true);
    setEndRoomError('');
    try {
      sessionStorage.setItem(`watch-party.host.${roomCode}`, hostToken);
      await apiRequest(`/room/${encodeURIComponent(roomCode)}/terminate`, {
        method: 'POST',
        headers: { 'X-Room-Host-Token': hostToken },
      });
      navigate(`/memory-wall?room=${encodeURIComponent(roomCode)}`, { replace: true });
    } catch (error) {
      setEndRoomError(error.message || 'Could not end this room.');
      setIsEndingRoom(false);
    }
  }

  return (
    <main className="room-flow-page">
      <header className="room-flow-header">
        <Link aria-label="Watch Party home" className="room-flow-brand" to="/">
          Watch <span>Party</span>
        </Link>
        <Link className="room-flow-home-link" to="/">Back to home</Link>
      </header>

      <section aria-labelledby="room-created-title" className="room-flow-content">
        <ol aria-label="Room creation steps" className="room-stepper">
          {steps.map((step, index) => (
            <li
              aria-current={index === 2 ? 'step' : undefined}
              className={index === 2 ? 'is-active' : 'is-complete'}
              key={step}
            >
              <span className="room-step-number">{index < 2 ? '✓' : index + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>

        <section className="room-settings-card room-created-card">
          <div className="room-created-heading">
            <span aria-hidden="true" className="room-created-mark">✓</span>
            <p className="room-eyebrow">Step 3 of 3</p>
            <h1 id="room-created-title">Your room is ready!</h1>
            <p>Share the link with everyone you want to invite.</p>
          </div>

          <section aria-labelledby="room-summary-title" className="room-summary">
            <h2 id="room-summary-title">Room summary</h2>
            <dl className="room-summary-list">
              <div>
                <dt>Room name</dt>
                <dd>{settings.name}</dd>
              </div>
              {settings.description && (
                <div>
                  <dt>Description</dt>
                  <dd>{settings.description}</dd>
                </div>
              )}
              <div>
                <dt>Host</dt>
                <dd>{settings.hostName}</dd>
              </div>
              <div>
                <dt>Visibility</dt>
                <dd>
                  {settings.visibility === 'private'
                    ? 'Private · Password protected'
                    : 'Public'}
                </dd>
              </div>
              <div>
                <dt>Max participants</dt>
                <dd>{settings.maxParticipants}</dd>
              </div>
              <div>
                <dt>Playback control</dt>
                <dd>{settings.playbackControl === 'everyone' ? 'Everyone' : 'Only the host'}</dd>
              </div>
              <div>
                <dt>Video source</dt>
                <dd>{sourceLabel}</dd>
              </div>
              {source.sourceType === 'link' && source.sourceUrl && (
                <div>
                  <dt>Video link</dt>
                  <dd className="room-summary-url">{source.sourceUrl}</dd>
                </div>
              )}
            </dl>
          </section>

          <section aria-labelledby="share-link-title" className="room-share-panel">
            <label id="share-link-title" htmlFor="room-share-link">Your share link</label>
            <div className="room-share-row">
              <input
                className="room-text-input room-share-input"
                id="room-share-link"
                readOnly
                value={shareLink}
              />
              <button className="room-copy-button" onClick={copyShareLink} type="button">
                {copied ? 'Copied!' : 'Copy'}
              </button>
            </div>
            {copyError && (
              <p aria-live="assertive" className="room-field-error" role="alert">{copyError}</p>
            )}
          </section>

          <div className="room-created-actions">
            <div>
              <Link
                className="room-home-button"
                state={{
                  hostToken,
                  room: {
                    roomCode,
                    name: settings.name,
                    description: settings.description,
                    visibility: settings.visibility,
                    maxParticipants: settings.maxParticipants,
                    playbackControl: settings.playbackControl,
                    sourceType: source.sourceType,
                    sourceUrl: source.sourceUrl,
                    hostName: settings.hostName,
                    isLocked: settings.playbackControl === 'host',
                    isHost: true,
                    isJoined: true,
                  },
                }}
                to={`/room/${encodeURIComponent(roomCode)}`}
              >
                Enter Room
              </Link>
              <p className="room-field-hint">You are entering as the host.</p>
              <button
                className="room-home-button room-end-room-button"
                disabled={isEndingRoom}
                onClick={endRoom}
                type="button"
              >
                {isEndingRoom ? 'Ending room…' : 'End Room'}
              </button>
            </div>
            <Link className="room-home-button" to="/">Back to Home</Link>
          </div>
          {endRoomError && (
            <p aria-live="assertive" className="room-field-error" role="alert">
              {endRoomError}
            </p>
          )}
        </section>
      </section>
    </main>
  );
}
