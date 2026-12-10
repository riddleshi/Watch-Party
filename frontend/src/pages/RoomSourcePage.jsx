import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { apiRequest } from '../api.js';

const steps = ['Room Settings', 'Video Source', 'Share'];

export function RoomSourcePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const settings = location.state?.settings;
  const [sourceType, setSourceType] = useState(location.state?.source?.sourceType ?? '');
  const [sourceUrl, setSourceUrl] = useState(location.state?.source?.sourceUrl ?? '');
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState('');

  if (!settings) {
    return <Navigate replace to="/create-room" />;
  }

  function chooseSource(sourceType) {
    setSourceType(sourceType);
    setError('');
  }

  async function createRoom() {
    if (!sourceType || isCreating) return;

    setError('');
    setIsCreating(true);
    try {
      const result = await apiRequest('/createRoom', {
        method: 'POST',
        body: JSON.stringify({
          ...settings,
          sourceType,
          ...(sourceType === 'link' ? { sourceUrl } : {}),
        }),
      });

      if (
        typeof result.roomCode !== 'string' ||
        !result.roomCode ||
        typeof result.hostToken !== 'string' ||
        !result.hostToken
      ) {
        throw new Error('The room was created, but its host access could not be prepared.');
      }

      navigate('/create-room/created', {
        state: {
          settings,
          source: { sourceType, sourceUrl },
          roomCode: result.roomCode,
          hostToken: result.hostToken,
        },
      });
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Unable to create the room.',
      );
    } finally {
      setIsCreating(false);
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

      <section aria-labelledby="room-source-title" className="room-flow-content">
        <ol aria-label="Room creation steps" className="room-stepper">
          {steps.map((step, index) => (
            <li
              aria-current={index === 1 ? 'step' : undefined}
              className={index === 0 ? 'is-complete' : index === 1 ? 'is-active' : ''}
              key={step}
            >
              <span className="room-step-number">{index === 0 ? '✓' : index + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>

        <section className="room-settings-card">
          <div className="room-settings-heading">
            <p className="room-eyebrow">Step 2 of 3</p>
            <h1 id="room-source-title">Choose your video source</h1>
            <p>Pick how you want to share what you’ll watch.</p>
          </div>

          <div aria-label="Video source" className="room-source-options" role="group">
            <button
              aria-pressed={sourceType === 'laptop'}
              className={`room-source-card room-laptop-card ${sourceType === 'laptop' ? 'is-selected' : ''}`}
              onClick={() => chooseSource('laptop')}
              disabled={isCreating}
              type="button"
            >
              <span aria-hidden="true" className="room-source-icon">
                <svg viewBox="0 0 64 54">
                  <rect height="37" rx="3" width="50" x="7" y="4" />
                  <path d="M3 47h58l-5 5H8Z" />
                  <path d="M19 18h26M19 25h18" />
                </svg>
              </span>
              <span className="room-source-card-title">Share from my laptop</span>
              <span className="room-coming-soon">Coming soon</span>
              <span className="room-source-description">
                Choose this to share a local file later.
              </span>
            </button>

            <button
              aria-pressed={sourceType === 'link'}
              className={`room-source-card room-link-card ${sourceType === 'link' ? 'is-selected' : ''}`}
              onClick={() => chooseSource('link')}
              disabled={isCreating}
              type="button"
            >
              <span aria-hidden="true" className="room-source-icon room-link-icon">
                <svg viewBox="0 0 64 54">
                  <path d="m25 34-4 4a11 11 0 0 1-16-16l10-10a11 11 0 0 1 16 0" />
                  <path d="m39 20 4-4a11 11 0 0 1 16 16L49 42a11 11 0 0 1-16 0" />
                  <path d="m22 31 20-20M22 43l20-20" />
                </svg>
              </span>
              <span className="room-source-card-title">Paste a link</span>
              <span className="room-source-description">
                Add a video link to share with your party.
              </span>
            </button>
          </div>

          {sourceType === 'link' && (
            <div className="room-field room-source-url-field">
              <label htmlFor="source-url">Video link</label>
              <input
                autoComplete="url"
                className="room-text-input"
                id="source-url"
                name="sourceUrl"
                onChange={(event) => {
                  setSourceUrl(event.target.value);
                  setError('');
                }}
                placeholder="Paste a link"
                type="text"
                value={sourceUrl}
                disabled={isCreating}
              />
            </div>
          )}

          {error && (
            <p aria-live="assertive" className="room-field-error room-create-error" role="alert">
              {error}
            </p>
          )}

          <div className="room-form-actions">
            <button
              className="room-cancel-link room-back-button"
              disabled={isCreating}
              onClick={() => navigate('/create-room', {
                state: { settings, source: { sourceType, sourceUrl } },
              })}
              type="button"
            >
              ← Back
            </button>
            <button
              className="room-next-button"
              disabled={!sourceType || isCreating}
              onClick={createRoom}
              type="button"
            >
              {isCreating ? 'Creating…' : 'Create Room'}
            </button>
          </div>
        </section>
      </section>
    </main>
  );
}
