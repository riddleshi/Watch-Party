const pool = require('./pool.js');

// Re-exported by queries.js and called from authController.register to create an account.
async function registerUser(username, email, password) {
  const { rows } = await pool.query(
    `INSERT INTO player (username, email, password, display_name)
     VALUES ($1, $2, $3, $1)
     RETURNING id, username, email, display_name AS "displayName", avatar_url AS "avatarUrl"`,
    [username, email, password],
  );
  return rows[0];
}

// Re-exported by queries.js and imported by passport.js/authController.js for login and password changes.
async function getUser(email) {
  const { rows } = await pool.query(
    `SELECT id, username, email, password, display_name AS "displayName",
        avatar_url AS "avatarUrl"
     FROM player WHERE email = $1`,
    [email],
  );
  return rows[0];
}

// Re-exported by queries.js and called by passport.js when restoring a serialized session user.
async function getPlayerById(id) {
  const { rows } = await pool.query(
    `SELECT id, username, email, COALESCE(display_name, username) AS "displayName",
        avatar_url AS "avatarUrl"
     FROM player WHERE id = $1`,
    [id],
  );
  return rows[0];
}

// Re-exported by queries.js and called by authController.updateProfile for dashboard edits.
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

// Re-exported by queries.js and called by authController.changePassword after bcrypt hashing.
async function updatePlayerPassword(id, passwordHash) {
  await pool.query('UPDATE player SET password = $2 WHERE id = $1', [id, passwordHash]);
}

module.exports = {
  getPlayerById,
  getUser,
  registerUser,
  updatePlayerPassword,
  updatePlayerProfile,
};
