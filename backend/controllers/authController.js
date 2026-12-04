const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const db = require('../db/queries');

const MAX_AVATAR_LENGTH = 900_000;

function isValidRegistration({ username, email, password }) {
  return (
    typeof username === 'string' &&
    /^[a-zA-Z0-9_]{3,32}$/.test(username) &&
    typeof email === 'string' &&
    email.trim().length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) &&
    typeof password === 'string' &&
    password.length >= 8 &&
    password.length <= 72 &&
    Buffer.byteLength(password, 'utf8') <= 72
  );
}

function isValidLogin({ email, password }) {
  return (
    typeof email === 'string' &&
    email.trim().length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) &&
    typeof password === 'string' &&
    password.length > 0 &&
    Buffer.byteLength(password, 'utf8') <= 72
  );
}

function isValidDisplayName({ displayName }) {
  return typeof displayName === 'string' && displayName.trim().length >= 1 &&
    displayName.trim().length <= 80;
}

function isValidAvatar({ avatarUrl }) {
  return avatarUrl === null || (
    typeof avatarUrl === 'string' && avatarUrl.length <= MAX_AVATAR_LENGTH &&
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(avatarUrl)
  );
}

function isValidPasswordChange({ currentPassword, newPassword }) {
  return typeof currentPassword === 'string' && currentPassword.length > 0 &&
    Buffer.byteLength(currentPassword, 'utf8') <= 72 &&
    typeof newPassword === 'string' && newPassword.length >= 8 &&
    newPassword.length <= 72 && Buffer.byteLength(newPassword, 'utf8') <= 72;
}

function requireAuthentication(req, res, next) {
  if (!req.isAuthenticated()) {
    return res.status(401).json({ message: 'Sign in to manage your account.' });
  }
  return next();
}

function setSessionDetails(req) {
  req.session.accountSession = {
    createdAt: new Date().toISOString(),
    userAgent: req.get('user-agent') || '',
  };
}

function getStoredSessions(req) {
  return new Promise((resolve, reject) => {
    req.sessionStore.all((error, sessions) => {
      if (error) return reject(error);
      return resolve(sessions || {});
    });
  });
}

function sessionFingerprint(sessionId) {
  return crypto.createHash('sha256').update(sessionId).digest('hex');
}

function getBrowserName(userAgent = '') {
  if (/edg\//i.test(userAgent)) return 'Microsoft Edge';
  if (/firefox\//i.test(userAgent)) return 'Firefox';
  if (/chrome\//i.test(userAgent)) return 'Chrome';
  if (/safari\//i.test(userAgent)) return 'Safari';
  return 'Browser session';
}

async function revokeOtherSessions(req) {
  const sessions = await getStoredSessions(req);
  const sessionIds = Object.entries(sessions)
    .filter(([sessionId, session]) => (
      sessionId !== req.sessionID &&
      String(session.passport?.user) === String(req.user.id)
    ))
    .map(([sessionId]) => sessionId);

  await Promise.all(sessionIds.map((sessionId) => new Promise((resolve, reject) => {
    req.sessionStore.destroy(sessionId, (error) => error ? reject(error) : resolve());
  })));
  return sessionIds.length;
}


function register(req, res, next) {
  const { username, email, password } = req.body ?? {};
  if (!isValidRegistration({ username, email, password })) {
    return res.status(400).json({
      message: 'Provide a 3–32 character username, valid email, and password of 8–72 characters.',
    });
  }

  bcrypt.hash(password, 12)
    .then((passwordHash) => db.registerUser(
      username.trim(),
      email.trim().toLowerCase(),
      passwordHash,
    ))
    .then((user) => {
      req.login(user, (error) => {
        if (error) return next(error);
        setSessionDetails(req);
        return res.status(201).json({ user });
      });
    })
    .catch((error) => {
      if (error.code === '23505') {
        return res.status(409).json({ message: 'That username or email is already in use.' });
      }
      return next(error);
    });
}

function logout(req, res, next) {
  req.logout((logoutError) => {
    if (logoutError) return next(logoutError);
    req.session.destroy((sessionError) => {
      if (sessionError) return next(sessionError);
      res.clearCookie('watchparty.sid', { path: '/' });
      return res.status(200).json({ message: 'Signed out.' });
    });
  });
}

function currentUser(req, res) {
  if (!req.isAuthenticated()) {
    return res.status(401).json({ authenticated: false });
  }
  return res.status(200).json({ authenticated: true, user: req.user });
}

async function updateProfile(req, res, next) {
  const { displayName, avatarUrl } = req.body ?? {};
  if (!isValidDisplayName({ displayName }) || !isValidAvatar({ avatarUrl })) {
    return res.status(400).json({ message: 'Provide a display name and a valid cropped avatar.' });
  }

  try {
    const user = await db.updatePlayerProfile(req.user.id, displayName.trim(), avatarUrl);
    req.user = user;
    return res.status(200).json({ user });
  } catch (error) {
    return next(error);
  }
}

async function changePassword(req, res, next) {
  const { currentPassword, newPassword } = req.body ?? {};
  if (!isValidPasswordChange({ currentPassword, newPassword })) {
    return res.status(400).json({ message: 'Use a current password and a new password of 8–72 characters.' });
  }

  try {
    const account = await db.getUser(req.user.email);
    if (!account || !(await bcrypt.compare(currentPassword, account.password))) {
      return res.status(400).json({ message: 'Your current password is incorrect.' });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({ message: 'Choose a password you have not used for this account.' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await db.updatePlayerPassword(req.user.id, passwordHash);
    const revokedSessions = await revokeOtherSessions(req);
    return res.status(200).json({ message: 'Password updated.', revokedSessions });
  } catch (error) {
    return next(error);
  }
}

async function listSessions(req, res, next) {
  try {
    const sessions = await getStoredSessions(req);
    const activeSessions = Object.entries(sessions)
      .filter(([, session]) => (
        String(session.passport?.user) === String(req.user.id) &&
        (!session.cookie?.expires || new Date(session.cookie.expires).getTime() > Date.now())
      ))
      .map(([sessionId, session]) => ({
        id: sessionFingerprint(sessionId),
        browser: getBrowserName(session.accountSession?.userAgent),
        createdAt: session.accountSession?.createdAt || null,
        current: sessionId === req.sessionID,
      }))
      .sort((first, second) => Number(second.current) - Number(first.current));

    return res.status(200).json({ sessions: activeSessions });
  } catch (error) {
    return next(error);
  }
}

async function revokeSession(req, res, next) {
  const { id } = req.body ?? {};
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) {
    return res.status(400).json({ message: 'Choose a valid session.' });
  }

  try {
    const sessions = await getStoredSessions(req);
    const match = Object.entries(sessions).find(([sessionId, session]) => (
      sessionFingerprint(sessionId) === id &&
      String(session.passport?.user) === String(req.user.id)
    ));
    if (!match) return res.status(404).json({ message: 'That session is no longer active.' });
    if (match[0] === req.sessionID) {
      return res.status(400).json({ message: 'Use Sign out to end your current session.' });
    }

    await new Promise((resolve, reject) => {
      req.sessionStore.destroy(match[0], (error) => error ? reject(error) : resolve());
    });
    return res.status(200).json({ message: 'Session signed out.' });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  currentUser,
  changePassword,
  isValidAvatar,
  isValidDisplayName,
  isValidLogin,
  isValidPasswordChange,
  isValidRegistration,
  listSessions,
  logout,
  requireAuthentication,
  revokeOtherSessions,
  revokeSession,
  register,
  setSessionDetails,
  updateProfile,
};
