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
}) {
  await pool.query(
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
}

async function getRoomByCode(roomCode) {
  const { rows } = await pool.query(
    `SELECT room_code, name, description, visibility, password_hash, host_token_hash, max_participants,
            playback_control, source_type, source_url, host_name, is_locked, playback_state
     FROM rooms
     WHERE room_code = $1`,
    [roomCode],
  );
  return rows[0];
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
  createRoom,
  getRoomByCode,
  getPlayerById,
  getUser,
  registerUser,
  updateRoomControls,
  updateRoomPlaybackState,
  updatePlayerPassword,
  updatePlayerProfile,
};
