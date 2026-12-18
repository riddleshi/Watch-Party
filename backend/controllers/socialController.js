const db = require('../db/queries');
const { sendFriendInviteNotification } = require('../utils/onesignal');
const crypto = require('node:crypto');

function requireUser(req, res) {
  if (!req.isAuthenticated()) {
    res.status(401).json({ message: 'Sign in to use friends and watch history.' });
    return null;
  }
  return req.user;
}

async function searchUsers(req, res, next) {
  const user = requireUser(req, res);
  if (!user) return undefined;
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (query.length < 2) return res.status(200).json({ users: [] });
  try {
    const users = await db.searchFriendUsers(user.id, query);
    return res.status(200).json({ users });
  } catch (error) {
    return next(error);
  }
}

async function getFriends(req, res, next) {
  const user = requireUser(req, res);
  if (!user) return undefined;
  try {
    const [friends, requests] = await Promise.all([
      db.getFriends(user.id),
      db.getFriendRequests(user.id),
    ]);
    return res.status(200).json({ friends, requests });
  } catch (error) {
    return next(error);
  }
}

async function sendFriendRequest(req, res, next) {
  const user = requireUser(req, res);
  if (!user) return undefined;
  const recipientId = Number(req.body?.recipientId);
  if (!Number.isSafeInteger(recipientId) || recipientId <= 0) {
    return res.status(400).json({ message: 'Choose a valid user.' });
  }
  try {
    const result = await db.createFriendRequest(user.id, recipientId);
    if (result.status === 'invalid') return res.status(400).json({ message: 'You cannot friend yourself.' });
    if (result.status === 'not_found') return res.status(404).json({ message: 'That user could not be found.' });
    if (result.status === 'already_friends') return res.status(409).json({ message: 'You are already friends.' });
    if (result.status === 'pending') return res.status(409).json({ message: 'A friend request is already pending.' });
    return res.status(201).json({ requestId: result.requestId });
  } catch (error) {
    return next(error);
  }
}

async function respondFriendRequest(req, res, next) {
  const user = requireUser(req, res);
  if (!user) return undefined;
  const requestId = Number(req.params.requestId);
  if (!Number.isSafeInteger(requestId) || requestId <= 0) {
    return res.status(400).json({ message: 'Choose a valid friend request.' });
  }
  if (!['accept', 'decline'].includes(req.params.action)) {
    return res.status(400).json({ message: 'Choose whether to accept or decline the request.' });
  }
  try {
    const result = await db.respondToFriendRequest(user.id, requestId, req.params.action === 'accept');
    if (result.status === 'not_found') return res.status(404).json({ message: 'This friend request could not be found.' });
    return res.status(200).json({ status: result.status });
  } catch (error) {
    return next(error);
  }
}

async function inviteFriend(req, res, next) {
  const user = requireUser(req, res);
  if (!user) return undefined;
  const friendId = Number(req.params.friendId);
  const roomCode = typeof req.body?.roomCode === 'string'
    ? req.body.roomCode.trim().toUpperCase()
    : '';
  if (!Number.isSafeInteger(friendId) || friendId <= 0 || !/^[A-Z0-9]{5,10}$/.test(roomCode)) {
    return res.status(400).json({ message: 'Choose a friend and a valid room.' });
  }
  try {
    const room = await db.getRoomByCode(roomCode);
    if (!room || room.ended_at) {
      return res.status(404).json({ message: 'This active watch room could not be found.' });
    }
    if (!(await db.isRoomMember(user.id, roomCode))) {
      return res.status(403).json({ message: 'Join this room before inviting a friend.' });
    }
    const friends = await db.getFriends(user.id);
    if (!friends.some((friend) => friend.id === friendId)) {
      return res.status(403).json({ message: 'You can only invite your friends.' });
    }
    const inviteToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(inviteToken).digest('hex');
    await db.createFriendRoomInvite({
      roomCode,
      inviterId: user.id,
      inviteeId: friendId,
      tokenHash,
    });
    let notification;
    try {
      notification = await sendFriendInviteNotification({
        recipientId: friendId,
        senderName: user.displayName || user.username,
        roomCode,
        inviteToken,
      });
    } catch (error) {
      await db.deleteFriendRoomInvite(tokenHash);
      if (Number.isInteger(error.status)) {
        return res.status(error.status).json({ message: error.message });
      }
      throw error;
    }
    return res.status(200).json({
      accepted: true,
      notificationId: notification.notificationId,
      recipients: notification.recipients,
    });
  } catch (error) {
    return next(error);
  }
}

async function getHistory(req, res, next) {
  const user = requireUser(req, res);
  if (!user) return undefined;
  const from = typeof req.query.from === 'string' ? req.query.from : '';
  const to = typeof req.query.to === 'string' ? req.query.to : '';
  const query = typeof req.query.query === 'string' ? req.query.query.trim() : '';
  const isValidDate = (value) => !value || (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(new Date(`${value}T00:00:00.000Z`).getTime()) &&
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  );
  if (query.length > 100 || !isValidDate(from) || !isValidDate(to) || (from && to && from > to)) {
    return res.status(400).json({ message: 'Check the search term and date range.' });
  }
  try {
    const history = await db.getWatchHistory(user.id, {
      query,
      from,
      to,
    });
    return res.status(200).json({ history });
  } catch (error) {
    return next(error);
  }
}

async function getHistoryItem(req, res, next) {
  const user = requireUser(req, res);
  if (!user) return undefined;
  const roomCode = String(req.params.roomCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{5,10}$/.test(roomCode)) {
    return res.status(404).json({ message: 'This watch party could not be found.' });
  }
  try {
    const item = await db.getWatchHistoryItem(user.id, roomCode);
    if (!item) return res.status(404).json({ message: 'This watch party could not be found.' });
    return res.status(200).json({ party: item });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getFriends,
  getHistory,
  getHistoryItem,
  inviteFriend,
  respondFriendRequest,
  searchUsers,
  sendFriendRequest,
};
