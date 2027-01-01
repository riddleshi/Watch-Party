const pool = require('./pool.js');

// Database operations called by socialController.js and re-exported for consumers through queries.js.

// Called by socialController.searchUsers; email is a search key but is intentionally not selected.
async function searchFriendUsers(playerId, query) {
  const { rows } = await pool.query(
    `SELECT p.id, p.username, COALESCE(p.display_name, p.username) AS "displayName",
            p.avatar_url AS "avatarUrl"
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

// Called by socialController.getFriends to split the current user's incoming/outgoing requests.
async function getFriendRequests(playerId) {
  const { rows } = await pool.query(
    `SELECT fr.id, fr.created_at AS "createdAt",
            p.id AS "userId", p.username,
            COALESCE(p.display_name, p.username) AS "displayName",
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

// Called by socialController.getFriends to return the signed-in user's friend list.
async function getFriends(playerId) {
  const { rows } = await pool.query(
    `SELECT p.id, p.username, COALESCE(p.display_name, p.username) AS "displayName",
            p.avatar_url AS "avatarUrl"
     FROM friendships f
     JOIN player p ON p.id = f.friend_id
     WHERE f.player_id = $1
     ORDER BY COALESCE(p.display_name, p.username)`,
    [playerId],
  );
  return rows;
}

// Called by socialController.sendFriendRequest; the constraint handles races after these transaction checks.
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
    // The constraint remains the final guard if two requests pass the read checks concurrently.
    if (error.code === '23505' && error.constraint === 'friend_requests_pending_pair_uq') {
      return { status: 'pending' };
    }
    throw error;
  } finally {
    client.release();
  }
}

// Called by socialController.respondToFriendRequest; locks the request and updates both friendship directions.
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

module.exports = {
  createFriendRequest,
  getFriends,
  getFriendRequests,
  respondToFriendRequest,
  searchFriendUsers,
};
