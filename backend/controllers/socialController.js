const db = require('../db/queries');

// Imported by routes/authRouter.js; each handler uses Passport's req.user and the query facade.

// Mounted on GET /users/search; returns matches from the authenticated user's perspective.
async function searchUsers(req, res, next) {
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (query.length < 2) return res.status(200).json({ users: [] });

  try {
    const users = await db.searchFriendUsers(req.user.id, query);
    return res.status(200).json({ users });
  } catch (error) {
    return next(error);
  }
}

// Mounted on GET /friends; loads friends and pending requests concurrently for the dashboard.
async function getFriends(req, res, next) {
  try {
    const [friends, requests] = await Promise.all([
      db.getFriends(req.user.id),
      db.getFriendRequests(req.user.id),
    ]);
    return res.status(200).json({ friends, requests });
  } catch (error) {
    return next(error);
  }
}

// Mounted on POST /friends/request; validates recipient ID and maps query statuses to HTTP responses.

//here the recepientId is the id of the user you want to send a friend request to
// this recepientId is passed in the body of the request and is validated to ensure it is a positive integer. 
// If the validation fails, a 400 Bad Request response is returned with an appropriate message. 
// If the validation passes, the function attempts to create a friend request using the database query function db.createFriendRequest 
// Depending on the result of this operation, different HTTP responses are returned to indicate success or various error conditions, 
// such as trying to friend oneself, user not found, already friends, or a pending request already exists.

async function sendFriendRequest(req, res, next) {
  const recipientId = Number(req.body?.recipientId);
  if (!Number.isSafeInteger(recipientId) || recipientId <= 0) {
    return res.status(400).json({ message: 'Choose a valid user.' });
  }

  try {
    const result = await db.createFriendRequest(req.user.id, recipientId);
    if (result.status === 'invalid') {
      return res.status(400).json({ message: 'You cannot friend yourself.' });
    }
    if (result.status === 'not_found') {
      return res.status(404).json({ message: 'That user could not be found.' });
    }
    if (result.status === 'already_friends') {
      return res.status(409).json({ message: 'You are already friends.' });
    }
    if (result.status === 'pending') {
      return res.status(409).json({ message: 'A friend request is already pending.' });
    }
    return res.status(201).json({ requestId: result.requestId });
  } catch (error) {
    return next(error);
  }
}

// Mounted on POST /friends/request/:requestId/:action; restricts actions to incoming requests.
async function respondFriendRequest(req, res, next) {
  const requestId = Number(req.params.requestId);
  if (!Number.isSafeInteger(requestId) || requestId <= 0) {
    return res.status(400).json({ message: 'Choose a valid friend request.' });
  }
  if (!['accept', 'decline'].includes(req.params.action)) {
    return res.status(400).json({ message: 'Choose whether to accept or decline the request.' });
  }

  try {
    const result = await db.respondToFriendRequest(
      req.user.id,
      requestId,
      req.params.action === 'accept',
    );
    if (result.status === 'not_found') {
      return res.status(404).json({ message: 'This friend request could not be found.' });
    }
    return res.status(200).json({ status: result.status });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getFriends,
  respondFriendRequest,
  searchUsers,
  sendFriendRequest,
};
