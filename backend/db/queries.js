const pool = require('./pool.js');

async function registerUser(username, email, password) {
  const { rows } = await pool.query(
    `INSERT INTO player (username, email, password, display_name)
     VALUES ($1, $2, $3, $1)
     RETURNING id, username, email, display_name AS "displayName", avatar_url AS "avatarUrl"`,
    [username, email, password],
  );
  return rows[0];
}

async function getUser(email) {
  const { rows } = await pool.query(
    `SELECT id, username, email, password, display_name AS "displayName",
        avatar_url AS "avatarUrl"
     FROM player WHERE email = $1`,
    [email],
  );
  return rows[0];
}

async function getPlayerById(id) {
  const { rows } = await pool.query(
    `SELECT id, username, email, COALESCE(display_name, username) AS "displayName",
        avatar_url AS "avatarUrl"
     FROM player WHERE id = $1`,
    [id],
  );
  return rows[0];
}

async function updatePlayerProfile(id, displayName, avatarUrl) {
  const { rows } = await pool.query(
    `UPDATE player
     SET display_name = $2, avatar_url = $3
     WHERE id = $1
     RETURNING id, username, email, display_name AS "displayName", avatar_url AS "avatarUrl"`,
    [id, displayName, avatarUrl],
  );
  return rows[0];
}

async function updatePlayerPassword(id, passwordHash) {
  await pool.query('UPDATE player SET password = $2 WHERE id = $1', [id, passwordHash]);
}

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

async function endRoom(roomCode) {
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
    await client.query(
      `INSERT INTO room_memories (
         room_code, room_name, visibility, member_names, ended_at
       )
       VALUES ($1, $2, $3, $4, $5)`,
      [
        roomCode,
        room.name,
        room.visibility,
        JSON.stringify(memberRows[0].member_names),
        endedRows[0].ended_at,
      ],
    );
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

async function getPublicMemories() {
  const { rows } = await pool.query(
    `SELECT room_code AS "roomCode", room_name AS "roomName",
            member_names AS "memberNames", ended_at AS "endedAt",
            movie_id::text AS "movieId", movie_title AS "movieTitle",
            movie_year AS "movieYear", poster_path AS "posterPath"
     FROM room_memories
     WHERE visibility = 'public'
     ORDER BY ended_at DESC`,
  );
  return rows;
}

async function getRoomMemory(roomCode) {
  const { rows } = await pool.query(
    `SELECT room_code AS "roomCode", room_name AS "roomName",
            member_names AS "memberNames", ended_at AS "endedAt",
            movie_id::text AS "movieId", movie_title AS "movieTitle",
            movie_year AS "movieYear", poster_path AS "posterPath"
     FROM room_memories
     WHERE room_code = $1`,
    [roomCode],
  );
  return rows[0];
}

async function setRoomMemoryMovie(roomCode, movie) {
  const { rows } = await pool.query(
    `UPDATE room_memories
     SET movie_id = $2, movie_title = $3, movie_year = $4, poster_path = $5
     WHERE room_code = $1
     RETURNING room_code`,
    [roomCode, movie.id, movie.title, movie.year, movie.posterPath],
  );
  return rows[0];
}

async function createRoomParticipant({
  participantId,
  roomCode,
  displayName,
  normalizedName,
  tokenHash,
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: roomRows } = await client.query(
      `SELECT max_participants, join_locked, ended_at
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
      await client.query('ROLLBACK');
      return { status: 'ended' };
    }
    if (room.join_locked) {
      await client.query('ROLLBACK');
      return { status: 'locked' };
    }

    const { rows: countRows } = await client.query(
      `SELECT COUNT(*)::integer AS participant_count
       FROM room_participants
       WHERE room_code = $1 AND is_active = TRUE`,
      [roomCode],
    );
    if (countRows[0].participant_count >= room.max_participants) {
      await client.query('ROLLBACK');
      return { status: 'full' };
    }

    const { rows: nameRows } = await client.query(
      `SELECT 1
       FROM room_participants
       WHERE room_code = $1 AND normalized_name = $2 AND is_active = TRUE`,
      [roomCode, normalizedName],
    );
    if (nameRows.length > 0) {
      await client.query('ROLLBACK');
      return { status: 'name_taken' };
    }

    await client.query(
      `INSERT INTO room_participants (
         participant_id, room_code, display_name, normalized_name, role, token_hash
       )
       VALUES ($1, $2, $3, $4, 'guest', $5)`,
      [participantId, roomCode, displayName, normalizedName, tokenHash],
    );
    await client.query('COMMIT');
    return { status: 'created' };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505' && error.constraint === 'room_participants_active_name_uq') {
      return { status: 'name_taken' };
    }
    throw error;
  } finally {
    client.release();
  }
}

async function activateRoomParticipant(roomCode, participantId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: roomRows } = await client.query(
      `SELECT max_participants, join_locked, ended_at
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
      await client.query('ROLLBACK');
      return { status: 'ended' };
    }

    const { rows: participantRows } = await client.query(
      `SELECT is_active
       FROM room_participants
       WHERE room_code = $1 AND participant_id = $2 AND role = 'guest'
       FOR UPDATE`,
      [roomCode, participantId],
    );
    const participant = participantRows[0];
    if (!participant) {
      await client.query('ROLLBACK');
      return { status: 'not_found' };
    }
    if (participant.is_active) {
      await client.query('COMMIT');
      return { status: 'active' };
    }
    if (room.join_locked) {
      await client.query('ROLLBACK');
      return { status: 'locked' };
    }

    const { rows: countRows } = await client.query(
      `SELECT COUNT(*)::integer AS participant_count
       FROM room_participants
       WHERE room_code = $1 AND is_active = TRUE`,
      [roomCode],
    );
    if (countRows[0].participant_count >= room.max_participants) {
      await client.query('ROLLBACK');
      return { status: 'full' };
    }

    await client.query(
      `UPDATE room_participants
       SET is_active = TRUE
       WHERE room_code = $1 AND participant_id = $2`,
      [roomCode, participantId],
    );
    await client.query('COMMIT');
    return { status: 'active' };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505' && error.constraint === 'room_participants_active_name_uq') {
      return { status: 'name_taken' };
    }
    throw error;
  } finally {
    client.release();
  }
}

async function getRoomParticipantById(roomCode, participantId) {
  const { rows } = await pool.query(
    `SELECT participant_id, display_name, role, token_hash, is_active, joined_at
     FROM room_participants
     WHERE room_code = $1 AND participant_id = $2`,
    [roomCode, participantId],
  );
  return rows[0];
}

async function getRoomHostParticipantId(roomCode) {
  const { rows } = await pool.query(
    `SELECT participant_id
     FROM room_participants
     WHERE room_code = $1 AND role = 'host'
     LIMIT 1`,
    [roomCode],
  );
  return rows[0]?.participant_id;
}

async function getRoomParticipants(roomCode) {
  const { rows } = await pool.query(
    `SELECT participant_id, display_name, role, joined_at
     FROM room_participants
     WHERE room_code = $1 AND is_active = TRUE
     ORDER BY CASE WHEN role = 'host' THEN 0 ELSE 1 END, joined_at`,
    [roomCode],
  );
  return rows;
}

async function countRoomParticipants(roomCode) {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::integer AS participant_count
     FROM room_participants
     WHERE room_code = $1 AND is_active = TRUE`,
    [roomCode],
  );
  return rows[0].participant_count;
}

async function setRoomParticipantActive(roomCode, participantId, isActive) {
  await pool.query(
    `UPDATE room_participants
     SET is_active = $3
     WHERE room_code = $1 AND participant_id = $2`,
    [roomCode, participantId, isActive],
  );
}

async function deleteRoomParticipant(roomCode, participantId) {
  await pool.query(
    'DELETE FROM room_participants WHERE room_code = $1 AND participant_id = $2',
    [roomCode, participantId],
  );
}

async function updateRoomAdmissionLock(roomCode, isLocked) {
  await pool.query(
    'UPDATE rooms SET join_locked = $2 WHERE room_code = $1',
    [roomCode, isLocked],
  );
}

async function resetActiveRoomParticipants() {
  await pool.query('UPDATE room_participants SET is_active = FALSE WHERE is_active = TRUE');
}

async function updateRoomPlaybackState(roomCode, playbackState) {
  await pool.query(
    'UPDATE rooms SET playback_state = $2 WHERE room_code = $1',
    [roomCode, JSON.stringify(playbackState)],
  );
}

async function updateRoomControls(roomCode, playbackControl, isLocked) {
  await pool.query(
    `UPDATE rooms
     SET playback_control = $2, is_locked = $3
     WHERE room_code = $1`,
    [roomCode, playbackControl, isLocked],
  );
}

module.exports = {
  activateRoomParticipant,
  countRoomParticipants,
  createRoom,
  createRoomParticipant,
  deleteRoomParticipant,
  endRoom,
  getRoomByCode,
  getRoomHostParticipantId,
  getPublicMemories,
  getRoomMemory,
  getRoomParticipantById,
  setRoomMemoryMovie,
  getRoomParticipants,
  getPlayerById,
  getUser,
  registerUser,
  resetActiveRoomParticipants,
  setRoomParticipantActive,
  updateRoomAdmissionLock,
  updateRoomControls,
  updateRoomPlaybackState,
  updatePlayerPassword,
  updatePlayerProfile,
};
