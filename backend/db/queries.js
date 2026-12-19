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

async function setRoomParticipantOnline(roomCode, participantId, isOnline) {
  await pool.query(
    `UPDATE room_participants
     SET is_online = $3
     WHERE room_code = $1 AND participant_id = $2`,
    [roomCode, participantId, isOnline],
  );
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
  hostPlayerId,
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
         participant_id, room_code, display_name, normalized_name, role, token_hash, player_id
       )
       VALUES ($1, $2, $3, $4, 'host', $5, $6)`,
      [
        hostParticipantId,
        roomCode,
        hostName,
        hostName.trim().toLowerCase(),
        hostTokenHash,
        hostPlayerId ?? null,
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
      `SELECT room_code, name, visibility, source_url, playback_state, created_at, ended_at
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
       SET is_active = FALSE, is_online = FALSE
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
    const { rows: historyMembers } = await client.query(
      `SELECT player_id, display_name
       FROM room_participants
       WHERE room_code = $1 AND player_id IS NOT NULL
       ORDER BY CASE WHEN role = 'host' THEN 0 ELSE 1 END, joined_at`,
      [roomCode],
    );
    const durationSeconds = Math.max(
      0,
      Math.floor((new Date(endedRows[0].ended_at).getTime() - new Date(room.created_at).getTime()) / 1000),
    );
    let playbackState = room.playback_state;
    if (typeof playbackState === 'string') {
      try {
        playbackState = JSON.parse(playbackState);
      } catch {
        playbackState = null;
      }
    }
    const videoTitle = Array.isArray(playbackState?.playlist)
      ? playbackState.playlist.find((item) => item?.videoId === playbackState.videoId)?.title ?? null
      : null;
    for (const member of historyMembers) {
      await client.query(
        `INSERT INTO watch_history (
           player_id, room_code, room_name, video_title, video_url,
           participants, duration_seconds, ended_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (player_id, room_code) DO UPDATE
         SET video_title = EXCLUDED.video_title,
             video_url = EXCLUDED.video_url,
             participants = EXCLUDED.participants,
             ended_at = EXCLUDED.ended_at,
             duration_seconds = EXCLUDED.duration_seconds`,
        [
          member.player_id,
          roomCode,
          room.name,
          videoTitle,
          room.source_url,
          JSON.stringify(memberRows[0].member_names),
          durationSeconds,
          endedRows[0].ended_at,
        ],
      );
    }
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

async function getRoomMemoryComments(roomCode) {
  const { rows } = await pool.query(
    `SELECT id::text AS id, author_name AS "authorName",
            comment_text AS comment, created_at AS "createdAt"
     FROM room_memory_comments
     WHERE room_code = $1
     ORDER BY created_at, id`,
    [roomCode],
  );
  return rows;
}

async function addRoomMemoryComment(roomCode, authorName, comment) {
  const { rows } = await pool.query(
    `INSERT INTO room_memory_comments (room_code, author_name, comment_text)
     SELECT room_code, $2, $3
     FROM room_memories
     WHERE room_code = $1
     RETURNING id::text AS id, author_name AS "authorName",
               comment_text AS comment, created_at AS "createdAt"`,
    [roomCode, authorName, comment],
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
  playerId,
  inviteTokenHash,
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
    if (inviteTokenHash) {
      const { rows: invites } = await client.query(
        `SELECT id
         FROM friend_room_invites
         WHERE token_hash = $1 AND invitee_id = $2 AND room_code = $3
           AND consumed_at IS NULL AND expires_at > NOW()
         FOR UPDATE`,
        [inviteTokenHash, playerId, roomCode],
      );
      if (!invites.length) {
        await client.query('ROLLBACK');
        return { status: 'invite_invalid' };
      }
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
         participant_id, room_code, display_name, normalized_name, role, token_hash, player_id
       )
       VALUES ($1, $2, $3, $4, 'guest', $5, $6)`,
      [participantId, roomCode, displayName, normalizedName, tokenHash, playerId ?? null],
    );
    if (inviteTokenHash) {
      await client.query(
        `UPDATE friend_room_invites
         SET consumed_at = NOW()
         WHERE token_hash = $1 AND invitee_id = $2 AND room_code = $3`,
        [inviteTokenHash, playerId, roomCode],
      );
    }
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
  await pool.query(
    'UPDATE room_participants SET is_active = FALSE, is_online = FALSE WHERE is_active = TRUE OR is_online = TRUE',
  );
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

async function searchFriendUsers(playerId, query) {
  const { rows } = await pool.query(
    `SELECT p.id, p.username, p.display_name AS "displayName", p.avatar_url AS "avatarUrl"
     FROM player p
     WHERE p.id <> $1
       AND (
         p.username ILIKE $2
         OR p.email ILIKE $2
         OR COALESCE(p.display_name, p.username) ILIKE $2
       )
     ORDER BY COALESCE(p.display_name, p.username)
     LIMIT 20`,
    [playerId, `%${query}%`],
  );
  return rows;
}

async function getFriendRequests(playerId) {
  const { rows } = await pool.query(
    `SELECT fr.id, fr.status, fr.created_at AS "createdAt",
            p.id AS "userId", p.username, COALESCE(p.display_name, p.username) AS "displayName",
            p.avatar_url AS "avatarUrl",
            CASE WHEN fr.requester_id = $1 THEN 'outgoing' ELSE 'incoming' END AS direction
     FROM friend_requests fr
     JOIN player p ON p.id = CASE
       WHEN fr.requester_id = $1 THEN fr.recipient_id
       ELSE fr.requester_id
     END
     WHERE (fr.requester_id = $1 OR fr.recipient_id = $1)
       AND fr.status = 'pending'
     ORDER BY fr.created_at DESC`,
    [playerId],
  );
  return rows;
}

async function getFriends(playerId) {
  const { rows } = await pool.query(
    `SELECT p.id, p.username, COALESCE(p.display_name, p.username) AS "displayName",
            p.avatar_url AS "avatarUrl",
            EXISTS (
              SELECT 1 FROM room_participants rp
              WHERE rp.player_id = p.id AND rp.is_online = TRUE
            ) AS online
     FROM friendships f
     JOIN player p ON p.id = f.friend_id
     WHERE f.player_id = $1
     ORDER BY COALESCE(p.display_name, p.username)`,
    [playerId],
  );
  return rows;
}

async function createFriendRequest(requesterId, recipientId) {
  if (requesterId === recipientId) return { status: 'invalid' };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: recipient } = await client.query(
      'SELECT 1 FROM player WHERE id = $1',
      [recipientId],
    );
    if (!recipient.length) {
      await client.query('ROLLBACK');
      return { status: 'not_found' };
    }
    const { rows: existingFriend } = await client.query(
      'SELECT 1 FROM friendships WHERE player_id = $1 AND friend_id = $2',
      [requesterId, recipientId],
    );
    if (existingFriend.length) {
      await client.query('ROLLBACK');
      return { status: 'already_friends' };
    }
    const { rows: existingRequest } = await client.query(
      `SELECT id FROM friend_requests
       WHERE status = 'pending'
         AND ((requester_id = $1 AND recipient_id = $2)
           OR (requester_id = $2 AND recipient_id = $1))
       LIMIT 1`,
      [requesterId, recipientId],
    );
    if (existingRequest.length) {
      await client.query('ROLLBACK');
      return { status: 'pending' };
    }
    const { rows } = await client.query(
      `INSERT INTO friend_requests (requester_id, recipient_id)
       VALUES ($1, $2)
       RETURNING id`,
      [requesterId, recipientId],
    );
    await client.query('COMMIT');
    return { status: 'created', requestId: rows[0].id };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function respondToFriendRequest(playerId, requestId, accept) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT requester_id, recipient_id
       FROM friend_requests
       WHERE id = $1 AND recipient_id = $2 AND status = 'pending'
       FOR UPDATE`,
      [requestId, playerId],
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      return { status: 'not_found' };
    }
    await client.query(
      `UPDATE friend_requests
       SET status = $3, updated_at = NOW()
       WHERE id = $1 AND recipient_id = $2 AND status = 'pending'`,
      [requestId, playerId, accept ? 'accepted' : 'declined'],
    );
    if (accept) {
      await client.query(
        `INSERT INTO friendships (player_id, friend_id) VALUES ($1, $2), ($2, $1)
         ON CONFLICT DO NOTHING`,
        [rows[0].requester_id, rows[0].recipient_id],
      );
    }
    await client.query('COMMIT');
    return { status: accept ? 'accepted' : 'declined' };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function getWatchHistory(playerId, { query = '', from = '', to = '' } = {}) {
  const values = [playerId];
  const filters = ['wh.player_id = $1'];
  if (query) {
    values.push(`%${query}%`);
    filters.push(`(wh.room_name ILIKE $${values.length}
      OR wh.video_title ILIKE $${values.length}
      OR wh.video_url ILIKE $${values.length})`);
  }
  if (from) {
    values.push(from);
    filters.push(`wh.ended_at >= $${values.length}::date`);
  }
  if (to) {
    values.push(to);
    filters.push(`wh.ended_at < ($${values.length}::date + INTERVAL '1 day')`);
  }
  const { rows } = await pool.query(
    `SELECT room_code AS "roomCode", room_name AS "roomName",
            video_title AS "videoTitle", video_url AS "videoUrl",
            participants, duration_seconds AS "durationSeconds", ended_at AS "endedAt"
     FROM watch_history wh
     WHERE ${filters.join(' AND ')}
     ORDER BY ended_at DESC
     LIMIT 100`,
    values,
  );
  return rows;
}

async function getWatchHistoryItem(playerId, roomCode) {
  const { rows } = await pool.query(
    `SELECT room_code AS "roomCode", room_name AS "roomName",
            video_title AS "videoTitle", video_url AS "videoUrl",
            participants, duration_seconds AS "durationSeconds", ended_at AS "endedAt"
     FROM watch_history
     WHERE player_id = $1 AND room_code = $2`,
    [playerId, roomCode],
  );
  return rows[0];
}

async function isRoomMember(playerId, roomCode) {
  const { rows } = await pool.query(
    `SELECT 1
     FROM room_participants
     WHERE player_id = $1 AND room_code = $2
     LIMIT 1`,
    [playerId, roomCode],
  );
  return rows.length > 0;
}

async function createFriendRoomInvite({ roomCode, inviterId, inviteeId, tokenHash }) {
  const { rows } = await pool.query(
    `INSERT INTO friend_room_invites (
       room_code, inviter_id, invitee_id, token_hash, expires_at
     )
     VALUES ($1, $2, $3, $4, NOW() + INTERVAL '24 hours')
     RETURNING id, expires_at AS "expiresAt"`,
    [roomCode, inviterId, inviteeId, tokenHash],
  );
  return rows[0];
}

async function deleteFriendRoomInvite(tokenHash) {
  await pool.query('DELETE FROM friend_room_invites WHERE token_hash = $1', [tokenHash]);
}

async function hasValidFriendRoomInvite(tokenHash, inviteeId, roomCode) {
  const { rows } = await pool.query(
    `SELECT 1 FROM friend_room_invites
     WHERE token_hash = $1 AND invitee_id = $2 AND room_code = $3
       AND consumed_at IS NULL AND expires_at > NOW()
     LIMIT 1`,
    [tokenHash, inviteeId, roomCode],
  );
  return rows.length > 0;
}

module.exports = {
  activateRoomParticipant,
  countRoomParticipants,
  createRoom,
  createRoomParticipant,
  createFriendRequest,
  createFriendRoomInvite,
  deleteFriendRoomInvite,
  deleteRoomParticipant,
  endRoom,
  getFriends,
  getFriendRequests,
  getWatchHistory,
  getWatchHistoryItem,
  isRoomMember,
  hasValidFriendRoomInvite,
  getRoomByCode,
  getRoomHostParticipantId,
  getPublicMemories,
  getRoomMemory,
  getRoomMemoryComments,
  getRoomParticipantById,
  addRoomMemoryComment,
  setRoomMemoryMovie,
  getRoomParticipants,
  getPlayerById,
  getUser,
  registerUser,
  resetActiveRoomParticipants,
  respondToFriendRequest,
  searchFriendUsers,
  setRoomParticipantActive,
  setRoomParticipantOnline,
  updateRoomAdmissionLock,
  updateRoomControls,
  updateRoomPlaybackState,
  updatePlayerPassword,
  updatePlayerProfile,
};
