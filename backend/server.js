require('dotenv').config({ path: require('node:path').join(__dirname, '..', '.env') });
const port = Number(process.env.PORT || 8080);

async function start() {
  const app = require('./app');
  const pool = require('./db/pool');
  await pool.query('SELECT 1');
  const server = app.listen(port, () => {
    console.log(`Watch Party API listening on http://localhost:${port}`);
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close(async () => {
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
