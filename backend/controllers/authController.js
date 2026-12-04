const bcrypt = require('bcryptjs');
const db = require('../db/queries');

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

module.exports = {
  currentUser,
  isValidLogin,
  isValidRegistration,
  logout,
  register,
};
