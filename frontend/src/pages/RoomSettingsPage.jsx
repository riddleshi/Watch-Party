import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

const defaultSettings = {
  name: '',
  description: '',
  visibility: 'public',
  password: '',
  maxParticipants: '2',
  playbackControl: 'host',
  hostName: '',
};

const steps = ['Room Settings', 'Video Source', 'Share'];

export function RoomSettingsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [settings, setSettings] = useState({
    ...defaultSettings,
    ...location.state?.settings,
    maxParticipants: String(
      location.state?.settings?.maxParticipants ?? defaultSettings.maxParticipants,
    ),
  });
  const [errors, setErrors] = useState({});
  const [showPassword, setShowPassword] = useState(false);

  function updateSetting(event) {
    const { name, value } = event.target;
    setSettings((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: '' }));
  }

  function continueToSource(event) {
    event.preventDefault();
    const nextErrors = {};
    const participantCount = Number(settings.maxParticipants);

    if (!settings.name.trim()) nextErrors.name = 'Enter a room name.';
    if (settings.visibility === 'private' && settings.password.length < 6) {
      nextErrors.password = 'Use at least 6 characters for the password.';
    }
    if (
      !Number.isInteger(participantCount) ||
      participantCount < 2 ||
      participantCount > 10
    ) {
      nextErrors.maxParticipants = 'Choose a number from 2 to 10.';
    }
    if (!settings.hostName.trim()) nextErrors.hostName = 'Enter the host name for this room.';

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    navigate('/create-room/source', {
      state: {
        settings: {
          ...settings,
          name: settings.name.trim(),
          description: settings.description.trim(),
          password: settings.visibility === 'private' ? settings.password : '',
          maxParticipants: participantCount,
          hostName: settings.hostName.trim(),
        },
        source: location.state?.source,
      },
    });
  }

  return (
    <main className="room-flow-page">
      <header className="room-flow-header">
        <Link aria-label="Watch Party home" className="room-flow-brand" to="/">
          Watch <span>Party</span>
        </Link>
        <Link className="room-flow-home-link" to="/">Back to home</Link>
      </header>

      <section aria-labelledby="room-settings-title" className="room-flow-content">
        <ol aria-label="Room creation steps" className="room-stepper">
          {steps.map((step, index) => (
            <li
              aria-current={index === 0 ? 'step' : undefined}
              className={index === 0 ? 'is-active' : ''}
              key={step}
            >
              <span className="room-step-number">{index + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>

        <section className="room-settings-card">
          <div className="room-settings-heading">
            <p className="room-eyebrow">Step 1 of 3</p>
            <h1 id="room-settings-title">Set up your room</h1>
            <p>Pick a few details before choosing what to watch.</p>
          </div>

          <form noValidate onSubmit={continueToSource}>
            <div className="room-field">
              <label htmlFor="room-name">Room name <span aria-hidden="true">*</span></label>
              <input
                autoComplete="off"
                className="room-text-input"
                id="room-name"
                maxLength={100}
                name="name"
                onChange={updateSetting}
                placeholder="Friday movie night"
                value={settings.name}
              />
              {errors.name && <p className="room-field-error" role="alert">{errors.name}</p>}
            </div>

            <div className="room-field">
              <label htmlFor="room-description">Description <span className="room-optional">(optional)</span></label>
              <textarea
                className="room-text-input room-description-input"
                id="room-description"
                name="description"
                onChange={updateSetting}
                placeholder="Add a note for your guests"
                rows={3}
                value={settings.description}
              />
            </div>

            <fieldset className="room-field room-fieldset">
              <legend>Who can join?</legend>
              <div className="room-choice-grid">
                <label className={`room-visibility-tile ${settings.visibility === 'public' ? 'is-selected' : ''}`}>
                  <input
                    checked={settings.visibility === 'public'}
                    name="visibility"
                    onChange={updateSetting}
                    type="radio"
                    value="public"
                  />
                  <span className="room-choice-copy">
                    <strong>Public</strong>
                    <span>Anyone with the link can join</span>
                  </span>
                  <span aria-hidden="true" className="room-choice-dot" />
                </label>
                <label className={`room-visibility-tile ${settings.visibility === 'private' ? 'is-selected' : ''}`}>
                  <input
                    checked={settings.visibility === 'private'}
                    name="visibility"
                    onChange={updateSetting}
                    type="radio"
                    value="private"
                  />
                  <span className="room-choice-copy">
                    <strong>Private</strong>
                    <span>Password required</span>
                  </span>
                  <span aria-hidden="true" className="room-choice-dot" />
                </label>
              </div>
            </fieldset>

            {settings.visibility === 'private' && (
              <div className="room-field">
                <label htmlFor="room-password">Room password</label>
                <div className="room-password-wrap">
                  <input
                    autoComplete="new-password"
                    className="room-text-input"
                    id="room-password"
                    maxLength={72}
                    name="password"
                    onChange={updateSetting}
                    type={showPassword ? 'text' : 'password'}
                    value={settings.password}
                  />
                  <button
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="room-password-toggle"
                    onClick={() => setShowPassword((current) => !current)}
                    type="button"
                  >
                    {showPassword ? (
                      <svg aria-hidden="true" viewBox="0 0 24 24">
                        <path d="M3 3 21 21M10.6 10.6a2 2 0 0 0 2.8 2.8" />
                        <path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c5.2 0 8.6 4.1 9.5 6.1a2 2 0 0 1 0 1.8 12.3 12.3 0 0 1-3.1 3.8M6.2 6.2a13.4 13.4 0 0 0-3.7 4.9 2 2 0 0 0 0 1.8C3.4 14.9 6.8 19 12 19c.9 0 1.8-.1 2.6-.4" />
                      </svg>
                    ) : (
                      <svg aria-hidden="true" viewBox="0 0 24 24">
                        <path d="M2.5 12s3.4-7 9.5-7 9.5 7 9.5 7-3.4 7-9.5 7-9.5-7-9.5-7Z" />
                        <circle cx="12" cy="12" r="2.5" />
                      </svg>
                    )}
                  </button>
                </div>
                {errors.password && <p className="room-field-error" role="alert">{errors.password}</p>}
                <p className="room-field-hint">At least 6 characters.</p>
              </div>
            )}

            <div className="room-field">
              <label htmlFor="max-participants">Max participants</label>
              <input
                className="room-text-input room-number-input"
                id="max-participants"
                max={10}
                min={2}
                name="maxParticipants"
                onChange={updateSetting}
                type="number"
                value={settings.maxParticipants}
              />
              {errors.maxParticipants && (
                <p className="room-field-error" role="alert">{errors.maxParticipants}</p>
              )}
            </div>

            <fieldset className="room-field room-fieldset">
              <legend>Who can control playback?</legend>
              <label className="room-radio-row">
                <input
                  checked={settings.playbackControl === 'host'}
                  name="playbackControl"
                  onChange={updateSetting}
                  type="radio"
                  value="host"
                />
                <span>Only me (host)</span>
              </label>
              <label className="room-radio-row">
                <input
                  checked={settings.playbackControl === 'everyone'}
                  name="playbackControl"
                  onChange={updateSetting}
                  type="radio"
                  value="everyone"
                />
                <span>Everyone</span>
              </label>
            </fieldset>

            <div className="room-field">
              <label htmlFor="host-name">Your name</label>
              <input
                autoComplete="name"
                className="room-text-input"
                id="host-name"
                maxLength={255}
                name="hostName"
                onChange={updateSetting}
                placeholder="What should guests call you?"
                value={settings.hostName}
              />
              {errors.hostName && <p className="room-field-error" role="alert">{errors.hostName}</p>}
              <p className="room-field-hint">Temporary host name for this room.</p>
            </div>

            <div className="room-form-actions">
              <Link className="room-cancel-link" to="/">Cancel</Link>
              <button className="room-next-button" type="submit">
                Next <span aria-hidden="true">→</span>
              </button>
            </div>
          </form>
        </section>
      </section>
    </main>
  );
}
