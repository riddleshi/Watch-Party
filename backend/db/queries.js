const pool = require('./pool.js');

async function registerUser(username, email, password) {
  const { rows } = await pool.query(
    `INSERT INTO player (username, email, password)
     VALUES ($1, $2, $3)
     RETURNING id, username, email`,
    [username, email, password],
  );
  return rows[0];
}

async function getUser(email) {
  const { rows } = await pool.query(
    'SELECT id, username, email, password FROM player WHERE email = $1',
    [email],
  );
  return rows[0];
}

async function getPlayerById(id) {
  const { rows } = await pool.query(
    'SELECT id, username, email FROM player WHERE id = $1',
    [id],
  );
  return rows[0];
}

async function createRoom({
  roomCode,
  name,
  description,
  visibility,
  passwordHash,
  maxParticipants,
  playbackControl,
  sourceType,
  sourceUrl,
  hostName,
}) {
  await pool.query(
    `INSERT INTO rooms (
       room_code, name, description, visibility, password_hash,
       max_participants, playback_control, source_type, source_url, host_name
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      roomCode,
      name,
      description,
      visibility,
      passwordHash,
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
    `SELECT room_code, name, description, visibility, password_hash, max_participants,
            playback_control, source_type, source_url, host_name, is_locked
     FROM rooms
     WHERE room_code = $1`,
    [roomCode],
  );
  return rows[0];
}

module.exports = {
  createRoom,
  getRoomByCode,
  getPlayerById,
  getUser,
  registerUser,
};
