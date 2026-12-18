import { useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { apiRequest } from './api.js';
import { AuthPage } from './pages/AuthPage.jsx';
import { PersonalDashboardPage } from './pages/PersonalDashboardPage.jsx';
import { RoomSettingsPage } from './pages/RoomSettingsPage.jsx';
import { RoomSourcePage } from './pages/RoomSourcePage.jsx';
import { RoomCreatedPage } from './pages/RoomCreatedPage.jsx';
import { RoomPlayerPage } from './pages/RoomPlayerPage.jsx';
import { MemoryWallPage } from './pages/MemoryWallPage.jsx';
import {
  JoinRoomPage,
  RoomLobbyPage,
  RoomPreviewPage,
} from './pages/RoomJoinPages.jsx';
import { readRecentRoom } from './utils/recentRoom.js';

function CrownDoodle() {
  return (
    <svg aria-hidden="true" className="home-card-icon crown-doodle" viewBox="0 0 128 86">
      <path
        d="M18 22 42 39 62 8 81 39 108 20 99 68 27 68Z"
        fill="#f17b58"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="5"
      />
      <path
        d="m27 68 72 1"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="5"
      />
    </svg>
  );
}

function FriendsDoodle() {
  return (
    <svg aria-hidden="true" className="home-card-icon friends-doodle" viewBox="0 0 150 100">
      <path
        d="m18 87 19-30 20 30Zm73 0 19-31 21 31Z"
        fill="#ffcf57"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="3"
      />
      <path
        d="m43 91 31-48 34 48Z"
        fill="#ffd45c"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="3"
      />
      <circle cx="37" cy="48" r="15" fill="#ffd45c" stroke="currentColor" strokeWidth="3" />
      <circle cx="112" cy="49" r="15" fill="#ffd45c" stroke="currentColor" strokeWidth="3" />
      <circle cx="75" cy="31" r="21" fill="#ffd45c" stroke="currentColor" strokeWidth="3" />
    </svg>
  );
}

function HomePage() {
  const [authStatus, setAuthStatus] = useState('checking');
  const [authError, setAuthError] = useState('');
  const [recentRoom] = useState(() => readRecentRoom(sessionStorage));

  useEffect(() => {
    let active = true;
    apiRequest('/profile')
      .then(({ authenticated }) => {
        if (active) setAuthStatus(authenticated ? 'signed-in' : 'signed-out');
      })
      .catch((error) => {
        if (!active) return;
        if (error.status === 401) {
          setAuthStatus('signed-out');
          return;
        }
        setAuthError(error.message || 'Could not check your account status.');
        setAuthStatus('signed-out');
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="home-page">
      <header className="home-header">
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
        <nav aria-label="Main navigation" className="home-nav">
          {authStatus === 'signed-in' ? (
            <Link to="/dashboard">Profile</Link>
          ) : authStatus === 'signed-out' ? (
            <>
              <Link to="/login">Sign in</Link>
              <Link to="/register">Sign up</Link>
            </>
          ) : null}
        </nav>
      </header>

      {authError && (
        <p aria-live="polite" className="home-auth-error" role="status">
          {authError}
        </p>
      )}

      <section aria-label="Get started" className="home-actions">
        <Link className="home-action-card host-card" to="/create-room">
          <CrownDoodle />
          <span>Host a Watch Party</span>
        </Link>
        <Link className="home-action-card join-card" to="/joinRoom">
          <FriendsDoodle />
          <span>Join a Watch Party</span>
        </Link>
      </section>

      <div className="home-memory-wall-action">
        <Link className="home-memory-wall-button" to="/memory-wall">
          Watch Party Memory Wall
        </Link>
      </div>

      {recentRoom && (
        <section aria-label="Recently joined room" className="home-rejoin-room">
          <div>
            <p className="home-rejoin-eyebrow">PICK UP WHERE YOU LEFT OFF</p>
            <h1>{recentRoom.name || `Room ${recentRoom.roomCode}`}</h1>
            <p>You joined as {recentRoom.role === 'host' ? 'the host' : 'a guest'}.</p>
          </div>
          <Link
            className="home-rejoin-link"
            to={`/room/${encodeURIComponent(recentRoom.roomCode)}`}
          >
            Rejoin room
          </Link>
        </section>
      )}
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<HomePage />} path="/" />
      <Route element={<AuthPage mode="login" />} path="/login" />
      <Route element={<AuthPage mode="register" />} path="/register" />
      <Route element={<PersonalDashboardPage />} path="/dashboard/*" />
      <Route element={<RoomSettingsPage />} path="/create-room" />
      <Route element={<RoomSourcePage />} path="/create-room/source" />
      <Route element={<RoomCreatedPage />} path="/create-room/created" />
      <Route element={<RoomPreviewPage />} path="/roomPreview/:roomCode" />
      <Route element={<JoinRoomPage />} path="/joinRoom" />
      <Route element={<RoomLobbyPage />} path="/lobby/:roomCode" />
      <Route element={<RoomPlayerPage />} path="/room/:roomCode" />
      <Route element={<MemoryWallPage />} path="/memory-wall" />
      <Route element={<Navigate replace to="/" />} path="*" />
    </Routes>
  );
}
