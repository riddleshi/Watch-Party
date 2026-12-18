require('dotenv').config({ path: require('node:path').join(__dirname, '..', '.env') });
const http = require('node:http');
const { Server } = require('socket.io');
const port = Number(process.env.PORT || 8080);

async function start() {
  const app = require('./app');
  const pool = require('./db/pool');
  const db = require('./db/queries');
  const { ensureRoomMemoryComments } = require('./db/populatedb');
  const { installRoomRealtime } = require('./realtime/roomRealtime');
  await pool.query('SELECT 1');
  await ensureRoomMemoryComments(pool);
  await db.resetActiveRoomParticipants();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: app.locals.allowedOrigins,
      credentials: true,
    },
  });
  app.set('io', io);
  io.engine.use(app.locals.sessionMiddleware);
  installRoomRealtime(io);

  server.listen(port, () => {
    console.log(`Watch Party API listening on http://localhost:${port}`);
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      io.close(async () => {
        await pool.end();
        process.exit(0);
      });
    });
  }
}

start().catch((error) => {
  console.error('Could not start the API:', error);
  process.exitCode = 1;
});
