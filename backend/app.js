require('dotenv').config();

//const requiredEnvironmentVariables = [
//  'DB_HOST',
//  'DB_USER',
//  'DB_NAME',
//  'DB_PASSWORD',
//  'DB_PORT',
//  'SESSION_SECRET',
//];
//const missingEnvironmentVariables = requiredEnvironmentVariables.filter(
//  (name) => !process.env[name]?.trim(),
//);
//
//if (missingEnvironmentVariables.length > 0) {
//  throw new Error(
//    `Missing environment variables: ${missingEnvironmentVariables.join(', ')}. ` +
//    'Copy backend/.env.example to backend/.env and set the values.',
//  );
//}
//
//if (process.env.SESSION_SECRET.length < 32) {
//  throw new Error('SESSION_SECRET must be at least 32 characters long.');
//}

const cors = require('cors');
const express = require('express');
const session = require('express-session');
const passport = require('passport');
const pool = require('./db/pool');
const configurePassport = require('./config/passport');
const authRouter = require('./routes/authRouter');
const roomRouter = require('./routes/roomRouter');

configurePassport(passport);

const app = express();
const isProduction = process.env.NODE_ENV === 'production';
const allowedOrigins = new Set([
  process.env.WEB_ORIGIN || 'http://localhost:5173',
]);

if (!isProduction) {
  allowedOrigins.add('http://localhost:5173');
  allowedOrigins.add('http://127.0.0.1:5173');
}

if (isProduction) app.set('trust proxy', 1);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origin is not allowed by CORS.'));
  },
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));
const sessionMiddleware = session({
  name: 'watchparty.sid',
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  },
});
app.locals.sessionMiddleware = sessionMiddleware;
app.locals.allowedOrigins = [...allowedOrigins];
app.use(sessionMiddleware);
app.use(passport.initialize());
app.use(passport.session());

app.get('/health', async (_req, res, next) => {
  try {
    await pool.query('SELECT 1');
    res.status(200).json({ status: 'ok' });
  } catch (error) {
    next(error);
  }
});

app.use('/', authRouter);
app.use('/', roomRouter);

app.use((_req, res) => {
  res.status(404).json({ message: 'API endpoint not found.' });
});

app.use((error, _req, res, _next) => {
  console.error('Unhandled API error:', error);
  res.status(500).json({ message: 'An unexpected server error occurred.' });
});

module.exports = app;
