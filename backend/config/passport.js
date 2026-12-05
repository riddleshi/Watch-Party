const bcrypt = require('bcryptjs');
const LocalStrategy = require('passport-local').Strategy;
const db = require('../db/queries');

function configurePassport(passport) {
  passport.use(
    new LocalStrategy(
      { usernameField: 'email', passwordField: 'password' },
      async (email, password, done) => {
        try {
          const user = await db.getUser(email.trim().toLowerCase());
          if (!user || !(await bcrypt.compare(password, user.password))) {
            return done(null, false, { message: 'Email or password is incorrect.' });
          }

          return done(null, {
            id: user.id,
            username: user.username,
            email: user.email,
            displayName: user.displayName || user.username,
            avatarUrl: user.avatarUrl || null,
          });
        } catch (error) {
          return done(error);
        }
      },
    ),
  );

  passport.serializeUser((user, done) => {
    done(null, user.id);
  });

  passport.deserializeUser(async (id, done) => {
    try {
      const user = await db.getPlayerById(id);
      if (!user) {
        return done(null, false);
      }
      return done(null, user);
    } catch (error) {
      return done(error);
    }
  });
}

module.exports = configurePassport;
