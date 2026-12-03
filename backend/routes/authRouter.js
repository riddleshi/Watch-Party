const express = require('express');
const passport = require('passport');
const authController = require('../controllers/authController');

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
      return res.status(200).json({ user: req.user });
    });
  })(req, res, next);
});
router.post('/logout', authController.logout);
router.get('/me', authController.currentUser);

module.exports = router;
