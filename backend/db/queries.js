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

module.exports = {
  getPlayerById,
  getUser,
  registerUser,
};
