import { useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { apiRequest } from '../api.js';
import { parseRoomCode } from '../utils/roomCode.js';
import { parseYouTubeVideo } from '../utils/youtube.js';
import {
  classifyRoomError,
  participantTokenKey,
  RoomFlowError,
  RoomFlowLoading,
  RoomFlowShell,
} from './RoomFlow.jsx';

// Renders the participant list supplied by the authorized lobby response.
function LobbyParticipants({ participants, maxParticipants }) {
  return (
    <section aria-labelledby="lobby-participants-title" className="room-lobby-panel">
      <div className="room-lobby-panel-heading">
        <h2 id="lobby-participants-title">Participants</h2>
        <span>{participants.length} / {maxParticipants}</span>
      </div>
      <ul className="room-lobby-participants">
        {participants.map((participant) => (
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
        {participants.length === 0 && (
          <li className="room-lobby-empty">No participants are inside yet.</li>
        )}
      </ul>
    </section>
  );
}

// Renders the current media details using a title when available or a YouTube link as fallback.
function LobbyWatchingPanel({ room, videoTitle, videoLink }) {
  return (
    <section aria-labelledby="lobby-playing-title" className="room-lobby-panel room-lobby-playing">
      <p className="room-eyebrow">Watching</p>
      {room.description && (
        <p className="room-lobby-description">{room.description}</p>
      )}
      <h2 id="lobby-playing-title">
        {videoTitle || (
          videoLink
            ? <a href={videoLink} rel="noreferrer" target="_blank">{videoLink}</a>
            : 'No video selected yet'
        )}
      </h2>
    </section>
  );
}

// Composes the lobby's heading, participant/media panels, and navigation into the watch room.
function RoomLobbyContent({ lobby, roomCode, videoTitle, videoLink }) {
  return (
    <RoomFlowShell>
      <section aria-labelledby="room-lobby-title" className="room-settings-card room-lobby-card">
        <div className="room-settings-heading">
          <p className="room-eyebrow">You’re in · Room {lobby.room.roomCode}</p>
          <h1 id="room-lobby-title">{lobby.room.name}</h1>
          <p>Here’s who’s inside and what the room is watching.</p>
        </div>
        <div className="room-lobby-grid">
          <LobbyParticipants
            maxParticipants={lobby.room.maxParticipants}
            participants={lobby.participants}
          />
          <LobbyWatchingPanel room={lobby.room} videoLink={videoLink} videoTitle={videoTitle} />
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

// Route screen shown after joining; it loads the authorized participant and playback snapshot.
export function RoomLobbyPage() {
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

  // Fetches lobby data only when a room-scoped participant token was recovered from session storage.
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

  // Sends missing credentials back to invite flow and maps backend errors to recovery screens.
  if (access.error) return <RoomFlowError kind={access.error} />;
  if (!access.token) return <Navigate replace to={`/roomPreview/${encodeURIComponent(roomCode)}`} />;
  if (loadError) {
    const kind = loadError.status === 401
      ? 'not-joined'
      : classifyRoomError(loadError) || 'unavailable';
    return <RoomFlowError kind={kind} message={loadError.message} roomCode={roomCode} />;
  }
  if (!lobby) return <RoomFlowLoading message="Getting the room ready…" />;

  // Reconciles saved state with the original source link for rooms created before playlist persistence.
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

  // Displays the authorized snapshot using view components above, then links into the synchronized player.
  return (
    <RoomLobbyContent
      lobby={lobby}
      roomCode={roomCode}
      videoLink={videoLink}
      videoTitle={videoTitle}
    />
  );
}
