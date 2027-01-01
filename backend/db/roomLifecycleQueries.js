const pool = require('./pool.js');

// Room writes used by room controllers and realtime handlers, then re-exported through queries.js.

// Called by accessController.createRoom; inserts room/host rows atomically while the controller returns the token once.
async function createRoom({
  roomCode,
  name,
  description,
  visibility,
  passwordHash,
  hostTokenHash,
  maxParticipants,
  playbackControl,
  sourceType,
  sourceUrl,
  hostName,
  hostParticipantId,
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO rooms (
         room_code, name, description, visibility, password_hash, host_token_hash,
         max_participants, playback_control, source_type, source_url, host_name
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        roomCode,
        name,
        description,
        visibility,
        passwordHash,
        hostTokenHash,
        maxParticipants,
        playbackControl,
        sourceType,
        sourceUrl,
        hostName,
      ],
    );
    await client.query(
      `INSERT INTO room_participants (
         participant_id, room_code, display_name, normalized_name, role, token_hash
       )
       VALUES ($1, $2, $3, $4, 'host', $5)`,
      [
        hostParticipantId,
        roomCode,
        hostName,
        hostName.trim().toLowerCase(),
        hostTokenHash,
      ],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Called by room access/lobby/memory controllers and Socket.IO auth; clients receive a filtered response instead.
async function getRoomByCode(roomCode) {
  const { rows } = await pool.query(
    `SELECT room_code, name, description, visibility, password_hash, host_token_hash, max_participants,
            playback_control, source_type, source_url, host_name, is_locked, join_locked, playback_state,
            ended_at
     FROM rooms
     WHERE room_code = $1`,
    [roomCode],
  );
  return rows[0];
}

// Called by lifecycleController.terminateRoom; locks the row so concurrent requests cannot partially save a memory.
async function endRoom(roomCode, memorySnapshot = null) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: roomRows } = await client.query(
      `SELECT room_code, name, visibility, ended_at
       FROM rooms
       WHERE room_code = $1
       FOR UPDATE`,
      [roomCode],
    );
    const room = roomRows[0];
    if (!room) {
      await client.query('ROLLBACK');
      return { status: 'not_found' };
    }
    if (room.ended_at) {
      await client.query('COMMIT');
      return { status: 'already_ended', room };
    }

    const { rows: endedRows } = await client.query(
      `UPDATE rooms
       SET ended_at = NOW()
       WHERE room_code = $1
       RETURNING ended_at`,
      [roomCode],
    );
    await client.query(
      `UPDATE room_participants
       SET is_active = FALSE
       WHERE room_code = $1 AND is_active = TRUE`,
      [roomCode],
    );
    if (memorySnapshot) {
      const { rows: memberRows } = await client.query(
        `SELECT COALESCE(
           jsonb_agg(
             display_name
             ORDER BY CASE WHEN role = 'host' THEN 0 ELSE 1 END, joined_at
           ),
           '[]'::jsonb
         ) AS member_names
         FROM room_participants
         WHERE room_code = $1`,
        [roomCode],
      );
      await client.query(
        `INSERT INTO room_memories (
           room_code, room_name, visibility, member_names, ended_at, movie_id,
           movie_title, movie_year, poster_path, media_type, youtube_video_id,
           youtube_video_title, youtube_videos
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          roomCode,
          room.name,
          room.visibility,
          JSON.stringify(memberRows[0].member_names),
          endedRows[0].ended_at,
          memorySnapshot.movieId,
          memorySnapshot.movieTitle,
          memorySnapshot.movieYear,
          memorySnapshot.posterPath,
          memorySnapshot.mediaType,
          memorySnapshot.youtubeVideoId,
          memorySnapshot.youtubeVideoTitle,
          JSON.stringify(memorySnapshot.youtubeVideos ?? []),
        ],
      );
    }
    // The room end, presence deactivation, and optional snapshot become visible together at commit.
    await client.query('COMMIT');
    return {
      status: 'ended',
      room: { ...room, ended_at: endedRows[0].ended_at },
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Called by lobbyController.setAdmissionLock after that controller verifies the host token.
async function updateRoomAdmissionLock(roomCode, isLocked) {
  await pool.query(
    'UPDATE rooms SET join_locked = $2 WHERE room_code = $1',
    [roomCode, isLocked],
  );
}

// Called by playbackHandlers.savePlaybackState; this snapshot seeds new sockets after process restarts.
async function updateRoomPlaybackState(roomCode, playbackState) {
  await pool.query(
    'UPDATE rooms SET playback_state = $2 WHERE room_code = $1',
    [roomCode, JSON.stringify(playbackState)],
  );
}

// Called by playbackHandlers.handleControlsChange before its in-memory state/broadcast update.
async function updateRoomControls(roomCode, playbackControl, isLocked) {
  await pool.query(
    `UPDATE rooms
     SET playback_control = $2, is_locked = $3
     WHERE room_code = $1`,
    [roomCode, playbackControl, isLocked],
  );
}

module.exports = {
  createRoom,
  endRoom,
  getRoomByCode,
  updateRoomAdmissionLock,
  updateRoomControls,
  updateRoomPlaybackState,
};
