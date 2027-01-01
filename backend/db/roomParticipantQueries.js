const pool = require('./pool.js');

// Room membership operations called by access/lobby controllers and realtime handlers via queries.js.

// Called by accessController.createGuestJoin; locks room state and checks capacity/name atomically.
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
    // The unique index closes the race between concurrent name checks and guest inserts.
    if (error.code === '23505' && error.constraint === 'room_participants_active_name_uq') {
      return { status: 'name_taken' };
    }
    throw error;
  } finally {
    client.release();
  }
}

// Called by lobbyController and Socket.IO authorization to reactivate a guest without overfilling the room.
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

// Called by room authorization/controller helpers before comparing the supplied secret with token_hash.
async function getRoomParticipantById(roomCode, participantId) {
  const { rows } = await pool.query(
    `SELECT participant_id, display_name, role, token_hash, is_active, joined_at
     FROM room_participants
     WHERE room_code = $1 AND participant_id = $2`,
    [roomCode, participantId],
  );
  return rows[0];
}

// Called by lobbyController and realtime authorization/connection setup to mirror host presence.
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

// Called by lobbyController.getRoomLobby to build the authorized active-participant response.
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

// Called by accessController.getRoomPreview to show a count without exposing participant identities.
async function countRoomParticipants(roomCode) {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::integer AS participant_count
     FROM room_participants
     WHERE room_code = $1 AND is_active = TRUE`,
    [roomCode],
  );
  return rows[0].participant_count;
}

// Called by realtime presence handlers and lobby authorization to mirror socket connectivity in PostgreSQL.
async function setRoomParticipantActive(roomCode, participantId, isActive) {
  await pool.query(
    `UPDATE room_participants
     SET is_active = $3
     WHERE room_code = $1 AND participant_id = $2`,
    [roomCode, participantId, isActive],
  );
}

// Called by accessController.createGuestJoin rollback when the raw token cannot be retained in the session.
async function deleteRoomParticipant(roomCode, participantId) {
  await pool.query(
    'DELETE FROM room_participants WHERE room_code = $1 AND participant_id = $2',
    [roomCode, participantId],
  );
}

// Called by server.js during startup because socket presence cannot survive a process restart.
async function resetActiveRoomParticipants() {
  await pool.query('UPDATE room_participants SET is_active = FALSE WHERE is_active = TRUE');
}

module.exports = {
  activateRoomParticipant,
  countRoomParticipants,
  createRoomParticipant,
  deleteRoomParticipant,
  getRoomHostParticipantId,
  getRoomParticipantById,
  getRoomParticipants,
  resetActiveRoomParticipants,
  setRoomParticipantActive,
};
