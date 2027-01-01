const express = require('express');
const passport = require('passport');
const authController = require('../controllers/authController');
const socialController = require('../controllers/socialController');

const router = express.Router();

router.post('/register', authController.register);
router.post('/login', (req, res, next) => {
  const { email, password } = req.body ?? {};
  if (!authController.isValidLogin({ email, password })) {
    return res.status(400).json({ message: 'Enter a valid email and password.' });
  }

  passport.authenticate('local', (authenticationError, user, info) => {
    if (authenticationError) return next(authenticationError);
    if (!user) {
      return res.status(401).json({
        message: info?.message || 'Email or password is incorrect.',
      });
    }

    return req.logIn(user, (loginError) => {
      if (loginError) return next(loginError);
      authController.setSessionDetails(req);
      return res.status(200).json({ user: req.user });
    });
  })(req, res, next);
});
router.post('/logout', authController.logout);
router.get('/me', authController.currentUser);
router.get('/profile', authController.requireAuthentication, authController.currentUser);
router.put('/profile', authController.requireAuthentication, authController.updateProfile);
router.post('/security/password', authController.requireAuthentication, authController.changePassword);
router.get('/sessions', authController.requireAuthentication, authController.listSessions);
router.post('/sessions/revoke', authController.requireAuthentication, authController.revokeSession);
router.post('/sessions/revoke-others', authController.requireAuthentication, async (req, res, next) => {
  try {
    const revokedSessions = await authController.revokeOtherSessions(req);
    return res.status(200).json({ revokedSessions });
  } catch (error) {
    return next(error);
  }
});
// Social endpoints require Passport authentication and delegate request logic to socialController.js.
router.get('/users/search', authController.requireAuthentication, socialController.searchUsers);
router.get('/friends', authController.requireAuthentication, socialController.getFriends);
router.post('/friends/request', authController.requireAuthentication, socialController.sendFriendRequest);
router.post(
  '/friends/request/:requestId/:action',
  authController.requireAuthentication,
  socialController.respondFriendRequest,
);

module.exports = router;
