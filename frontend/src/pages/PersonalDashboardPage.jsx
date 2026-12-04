import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { apiRequest } from '../api.js';
import './personal-dashboard.css';

function Avatar({ user, size = 'regular' }) {
  const label = user.displayName || user.username || 'Member';
  return (
    <span aria-label={`${label}'s avatar`} className={`account-avatar account-avatar-${size}`}>
      {user.avatarUrl ? <img alt="" src={user.avatarUrl} /> : label.slice(0, 1).toUpperCase()}
    </span>
  );
}

function AccountFrame({ children, screen, user, onSignOut, error }) {
  return (
    <main className="account-app">
      <header className="home-header account-home-header">
        <div aria-hidden="true" className="home-header-dots">
          <span />
          <span />
          <span />
          <span />
        </div>
        <Link aria-label="Watch Party home" className="home-logo" to="/">
          <span>Watch</span>
          <span>Party</span>
          <span aria-hidden="true" className="home-logo-clock">
            <span className="home-logo-hand home-logo-hand-long" />
            <span className="home-logo-hand home-logo-hand-short" />
            <span className="home-logo-pivot" />
          </span>
        </Link>
        <nav aria-label="Account navigation" className="home-nav account-header-nav">
          <Link aria-current={screen === 'dashboard' ? 'page' : undefined} to="/dashboard">Home</Link>
          <Link aria-current={screen === 'profile' || screen === 'avatar' ? 'page' : undefined} to="/dashboard/profile">Profile</Link>
          <Link aria-current={screen === 'security' ? 'page' : undefined} to="/dashboard/security">Security</Link>
          <button className="account-signout-pill" onClick={onSignOut} type="button">Sign out</button>
        </nav>
      </header>
      <section className="account-workspace">
        {error && <p aria-live="polite" className="account-alert account-alert-error">{error}</p>}
        <div className="account-content">{children}</div>
      </section>
    </main>
  );
}

function PageHeading({ eyebrow, title, description }) {
  return (
    <div className="account-page-heading">
      <p className="account-eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      {description && <p className="account-page-description">{description}</p>}
    </div>
  );
}

function OverviewScreen({ user }) {
  const navigate = useNavigate();
  const displayName = user.displayName || user.username;
  return (
    <>
      <PageHeading eyebrow="ACCOUNT / OVERVIEW" title={`Good to see you, ${displayName}.`} description="A little space to keep your Watch Party account in order." />
      <section className="account-welcome-band">
        <div className="account-welcome-copy">
          <span className="account-welcome-kicker">YOUR WATCH PARTY ID</span>
          <h2>Make yourself<br />at home.</h2>
          <p>Keep your profile current and your account protected.</p>
        </div>
        <div aria-hidden="true" className="account-welcome-art">
          <span className="account-art-ring account-art-ring-one" />
          <span className="account-art-ring account-art-ring-two" />
          <span className="account-art-ticket">WP<br /><b>✳</b></span>
          <span className="account-art-spark account-art-spark-one">✳</span>
          <span className="account-art-spark account-art-spark-two">✦</span>
        </div>
      </section>

      <div className="account-section-title">
        <div>
          <p className="account-eyebrow">YOUR DETAILS</p>
          <h2>Account at a glance</h2>
        </div>
      </div>
      <section className="account-overview-grid">
        <article className="account-profile-summary">
          <div className="account-profile-summary-top">
            <Avatar size="large" user={user} />
            <span className="account-status-pill"><span /> Profile active</span>
          </div>
          <h3>{displayName}</h3>
          <p>{user.email}</p>
          <button className="account-button account-button-dark" onClick={() => navigate('/dashboard/profile')} type="button">
            Edit profile <span aria-hidden="true">↗</span>
          </button>
        </article>

        <article className="account-shortcut-card account-shortcut-profile">
          <div className="account-shortcut-icon account-shortcut-icon-coral"><span aria-hidden="true" className="account-nav-symbol symbol-person" /></div>
          <span className="account-shortcut-label">PROFILE</span>
          <h3>Show up as you.</h3>
          <p>Update your display name and profile picture.</p>
          <button aria-label="Open profile settings" className="account-arrow-button" onClick={() => navigate('/dashboard/profile')} type="button">↗</button>
        </article>

        <article className="account-shortcut-card account-shortcut-security">
          <div className="account-shortcut-icon account-shortcut-icon-green"><span aria-hidden="true" className="account-nav-symbol symbol-shield" /></div>
          <span className="account-shortcut-label">SECURITY</span>
          <h3>Keep things secure.</h3>
          <p>Change your password or check signed-in devices.</p>
          <button aria-label="Open security settings" className="account-arrow-button" onClick={() => navigate('/dashboard/security')} type="button">↗</button>
        </article>
      </section>
      <p className="account-footnote"><span aria-hidden="true">✳</span> Your account details are private and only visible to you.</p>
    </>
  );
}

function ProfileScreen({ user, onUserUpdated, onChooseAvatar }) {
  const [displayName, setDisplayName] = useState(user.displayName || user.username || '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function saveProfile(event) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const result = await apiRequest('/profile', {
        method: 'PUT',
        body: JSON.stringify({ displayName, avatarUrl: user.avatarUrl || null }),
      });
      onUserUpdated(result.user);
      setMessage('Your profile has been updated.');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to save your profile.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeading eyebrow="ACCOUNT / PROFILE" title="Edit profile" description="The details your friends will see when you join a party." />
      <form className="account-form-layout" onSubmit={saveProfile}>
        <section className="account-form-panel account-profile-photo-panel">
          <div>
            <p className="account-panel-kicker">PROFILE PHOTO</p>
            <p className="account-panel-hint">A friendly face goes a long way.</p>
          </div>
          <Avatar size="xlarge" user={{ ...user, displayName }} />
          <button className="account-button account-button-outline" onClick={onChooseAvatar} type="button">Change photo</button>
          <span className="account-microcopy">JPG, PNG or WebP. Cropped to a square.</span>
        </section>

        <section className="account-form-panel account-profile-fields-panel">
          <label className="account-field">
            <span>Display name</span>
            <input autoComplete="nickname" maxLength={80} onChange={(event) => setDisplayName(event.target.value)} required value={displayName} />
            <small>This is how your name appears around Watch Party.</small>
          </label>
          <label className="account-field">
            <span>Email address</span>
            <input autoComplete="email" readOnly value={user.email} />
            <small>Your email address is used to sign in.</small>
          </label>
          {error && <p aria-live="polite" className="account-inline-message account-inline-error">{error}</p>}
          {message && <p aria-live="polite" className="account-inline-message account-inline-success">{message}</p>}
          <div className="account-form-actions">
            <Link className="account-text-link" to="/dashboard">Cancel</Link>
            <button className="account-button account-button-dark" disabled={busy} type="submit">{busy ? 'Saving…' : 'Save changes'}</button>
          </div>
        </section>
      </form>
    </>
  );
}

function PasswordForm({ onPasswordChanged }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function changePassword(event) {
    event.preventDefault();
    setMessage('');
    setError('');
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const result = await apiRequest('/security/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMessage(`${result.message} ${result.revokedSessions ? `${result.revokedSessions} other session${result.revokedSessions === 1 ? '' : 's'} signed out.` : ''}`.trim());
      onPasswordChanged();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to update your password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="account-security-form" onSubmit={changePassword}>
      <div className="account-panel-heading">
        <div>
          <p className="account-panel-kicker">PASSWORD</p>
          <h2>Change your password</h2>
          <p>Use a unique password you do not use elsewhere.</p>
        </div>
        <span aria-hidden="true" className="account-panel-mark">01</span>
      </div>
      <div className="account-password-grid">
        <label className="account-field">
          <span>Current password</span>
          <input autoComplete="current-password" maxLength={72} minLength={1} onChange={(event) => setCurrentPassword(event.target.value)} required type="password" value={currentPassword} />
        </label>
        <label className="account-field">
          <span>New password</span>
          <input autoComplete="new-password" maxLength={72} minLength={8} onChange={(event) => setNewPassword(event.target.value)} required type="password" value={newPassword} />
          <small>Use at least 8 characters.</small>
        </label>
        <label className="account-field account-field-confirm">
          <span>Confirm new password</span>
          <input autoComplete="new-password" maxLength={72} minLength={8} onChange={(event) => setConfirmPassword(event.target.value)} required type="password" value={confirmPassword} />
        </label>
      </div>
      {error && <p aria-live="polite" className="account-inline-message account-inline-error">{error}</p>}
      {message && <p aria-live="polite" className="account-inline-message account-inline-success">{message}</p>}
      <div className="account-form-actions">
        <span className="account-microcopy">You will stay signed in on this device.</span>
        <button className="account-button account-button-dark" disabled={busy} type="submit">{busy ? 'Updating…' : 'Update password'}</button>
      </div>
    </form>
  );
}

function SecurityScreen({ sessions, sessionsError, onRefreshSessions, onRevokeSession, onRevokeOthers }) {
  const [sessionBusy, setSessionBusy] = useState(false);
  return (
    <>
      <PageHeading eyebrow="ACCOUNT / SECURITY" title="Security" description="Manage your password and the devices signed in to your account." />
      <PasswordForm onPasswordChanged={onRefreshSessions} />
      <section className="account-sessions-panel">
        <div className="account-panel-heading account-session-heading">
          <div>
            <p className="account-panel-kicker">ACTIVE SESSIONS</p>
            <h2>Where you’re signed in</h2>
            <p>Sign out of devices you no longer use.</p>
          </div>
          <span className="account-session-count">{sessions.length} {sessions.length === 1 ? 'device' : 'devices'}</span>
        </div>
        {sessionsError && <p aria-live="polite" className="account-inline-message account-inline-error">{sessionsError}</p>}
        <div className="account-session-list">
          {sessions.map((session) => (
            <article className="account-session-row" key={session.id}>
              <span aria-hidden="true" className="account-device-icon"><span /></span>
              <div className="account-session-device">
                <strong>{session.browser}</strong>
                <span>{session.createdAt ? `Signed in ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(session.createdAt))}` : 'Active session'}</span>
              </div>
              {session.current ? (
                <span className="account-current-session"><i /> This device</span>
              ) : (
                <button aria-label={`Sign out ${session.browser} session`} className="account-revoke-button" disabled={sessionBusy} onClick={async () => { setSessionBusy(true); await onRevokeSession(session.id); setSessionBusy(false); }} type="button">Sign out</button>
              )}
            </article>
          ))}
          {!sessions.length && !sessionsError && <p className="account-empty-sessions">No active sessions found.</p>}
        </div>
        <div className="account-session-footer">
          <p>Not you? Sign out of every other device.</p>
          <button className="account-button account-button-outline" disabled={sessionBusy || sessions.every((session) => session.current)} onClick={async () => { setSessionBusy(true); await onRevokeOthers(); setSessionBusy(false); }} type="button">Sign out other sessions</button>
        </div>
      </section>
    </>
  );
}

function AvatarCropScreen({ user, imageUrl, onChooseImage, onSave, onCancel }) {
  const [zoom, setZoom] = useState(1);
  const [position, setPosition] = useState({ x: 50, y: 50 });
  const [imageSize, setImageSize] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stageRef = useRef(null);
  const dragRef = useRef(null);

  useEffect(() => {
    if (!imageUrl) return undefined;
    const image = new Image();
    image.onload = () => setImageSize({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => setError('This image could not be opened. Please choose another one.');
    image.src = imageUrl;
  }, [imageUrl]);

  function onPointerDown(event) {
    if (!imageSize) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY, position };
  }

  function onPointerMove(event) {
    if (!dragRef.current || !stageRef.current || !imageSize) return;
    const stage = stageRef.current.getBoundingClientRect();
    const scale = Math.max(stage.width / imageSize.width, stage.height / imageSize.height) * zoom;
    const overflowX = Math.max(1, imageSize.width * scale - stage.width);
    const overflowY = Math.max(1, imageSize.height * scale - stage.height);
    setPosition({
      x: Math.max(0, Math.min(100, dragRef.current.position.x - ((event.clientX - dragRef.current.x) / overflowX) * 100)),
      y: Math.max(0, Math.min(100, dragRef.current.position.y - ((event.clientY - dragRef.current.y) / overflowY) * 100)),
    });
  }

  function onPointerUp() {
    dragRef.current = null;
  }

  async function saveCrop() {
    if (!imageUrl || !imageSize) return;
    setBusy(true);
    setError('');
    try {
      const image = new Image();
      image.src = imageUrl;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const context = canvas.getContext('2d');
      const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight) * zoom;
      const width = image.naturalWidth * scale;
      const height = image.naturalHeight * scale;
      const x = -(width - canvas.width) * (position.x / 100);
      const y = -(height - canvas.height) * (position.y / 100);
      context.drawImage(image, x, y, width, height);
      await onSave(canvas.toDataURL('image/jpeg', 0.84));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to save your photo.');
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeading eyebrow="ACCOUNT / PROFILE PHOTO" title="Crop your photo" description="Drag to reposition, then adjust the zoom until it feels right." />
      <section className="account-crop-layout">
        {!imageUrl ? (
          <div className="account-crop-empty">
            <Avatar size="xlarge" user={user} />
            <p>Choose an image to start cropping.</p>
            <button className="account-button account-button-dark" onClick={onChooseImage} type="button">Choose photo</button>
          </div>
        ) : (
          <>
            <div className="account-crop-preview-wrap">
              <div
                aria-label="Drag image to adjust crop"
                className="account-crop-stage"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                ref={stageRef}
                role="img"
              >
                <img alt="" draggable="false" src={imageUrl} style={{ objectPosition: `${position.x}% ${position.y}%`, transform: `scale(${zoom})` }} />
                <span aria-hidden="true" className="account-crop-mask" />
              </div>
              <div className="account-crop-caption"><span>PREVIEW</span><Avatar size="regular" user={user} /></div>
            </div>
            <div className="account-crop-controls">
              <label className="account-field account-zoom-field">
                <span>Zoom</span>
                <div className="account-range-line"><span>−</span><input aria-label="Zoom photo" max="2.5" min="1" onChange={(event) => setZoom(Number(event.target.value))} step="0.01" type="range" value={zoom} /><span>+</span></div>
              </label>
              {error && <p aria-live="polite" className="account-inline-message account-inline-error">{error}</p>}
              <div className="account-crop-actions">
                <button className="account-text-link" onClick={onCancel} type="button">Cancel</button>
                <button className="account-button account-button-dark" disabled={busy || !imageSize} onClick={saveCrop} type="button">{busy ? 'Saving…' : 'Save photo'}</button>
              </div>
              <p className="account-microcopy">Your photo is stored with your account and shown as a square.</p>
            </div>
          </>
        )}
      </section>
    </>
  );
}

export function PersonalDashboardPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const fileInputRef = useRef(null);
  const [user, setUser] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [sessionsError, setSessionsError] = useState('');
  const [error, setError] = useState('');
  const [imageUrl, setImageUrl] = useState(location.state?.imageUrl || '');
  const [loading, setLoading] = useState(true);
  const screen = location.pathname.endsWith('/profile') ? 'profile'
    : location.pathname.endsWith('/security') ? 'security'
      : location.pathname.endsWith('/avatar') ? 'avatar' : 'dashboard';

  useEffect(() => {
    let active = true;
    apiRequest('/profile')
      .then((result) => {
        if (active && result.authenticated) setUser(result.user);
        else if (active) navigate('/login', { replace: true });
      })
      .catch(() => {
        if (active) navigate('/login', { replace: true });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [navigate]);

  useEffect(() => {
    setImageUrl(location.state?.imageUrl || '');
  }, [location.key, location.state]);

  async function refreshSessions() {
    setSessionsError('');
    try {
      const result = await apiRequest('/sessions');
      setSessions(result.sessions);
    } catch (requestError) {
      setSessionsError(requestError instanceof Error ? requestError.message : 'Unable to load sessions.');
    }
  }

  useEffect(() => {
    if (user && screen === 'security') refreshSessions();
  }, [user, screen]);

  function selectImage(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Choose an image file to continue.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Choose an image smaller than 10 MB.');
      return;
    }
    setError('');
    if (imageUrl.startsWith('blob:')) URL.revokeObjectURL(imageUrl);
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    navigate('/dashboard/avatar', { state: { imageUrl: url } });
  }

  async function signOut() {
    setError('');
    try {
      await apiRequest('/logout', { method: 'POST' });
      navigate('/login', { replace: true });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to sign out.');
    }
  }

  async function revokeSession(id) {
    try {
      await apiRequest('/sessions/revoke', { method: 'POST', body: JSON.stringify({ id }) });
      await refreshSessions();
    } catch (requestError) {
      setSessionsError(requestError instanceof Error ? requestError.message : 'Unable to sign out that session.');
    }
  }

  async function revokeOtherSessions() {
    try {
      await apiRequest('/sessions/revoke-others', { method: 'POST' });
      await refreshSessions();
    } catch (requestError) {
      setSessionsError(requestError instanceof Error ? requestError.message : 'Unable to sign out other sessions.');
    }
  }

  async function saveAvatar(avatarUrl) {
    const result = await apiRequest('/profile', {
      method: 'PUT',
      body: JSON.stringify({ displayName: user.displayName || user.username, avatarUrl }),
    });
    setUser(result.user);
    if (imageUrl.startsWith('blob:')) URL.revokeObjectURL(imageUrl);
    setImageUrl('');
    navigate('/dashboard/profile', { replace: true, state: null });
  }

  if (loading || !user) {
    return <main className="account-loading">Checking your account…</main>;
  }

  return (
    <AccountFrame error={error} onSignOut={signOut} screen={screen} user={user}>
      <input accept="image/*" className="account-file-input" onChange={(event) => selectImage(event.target.files?.[0])} ref={fileInputRef} type="file" />
      {screen === 'dashboard' && <OverviewScreen user={user} />}
      {screen === 'profile' && <ProfileScreen onChooseAvatar={() => fileInputRef.current?.click()} onUserUpdated={setUser} user={user} />}
      {screen === 'security' && <SecurityScreen onRefreshSessions={refreshSessions} onRevokeOthers={revokeOtherSessions} onRevokeSession={revokeSession} sessions={sessions} sessionsError={sessionsError} />}
      {screen === 'avatar' && <AvatarCropScreen imageUrl={imageUrl} onCancel={() => { if (imageUrl.startsWith('blob:')) URL.revokeObjectURL(imageUrl); setImageUrl(''); navigate('/dashboard/profile'); }} onChooseImage={() => fileInputRef.current?.click()} onSave={saveAvatar} user={user} />}
    </AccountFrame>
  );
}