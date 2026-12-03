const { Client } = require('pg');
require('dotenv').config({ path: require('node:path').join(__dirname, '..', '..', '.env') });

const SQL = `CREATE TABLE IF NOT EXISTS player (
  id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  username VARCHAR(255) NOT NULL UNIQUE,
  email VARCHAR(255) NOT NULL UNIQUE,
  password VARCHAR(255) NOT NULL
);`;

async function main() {
  const requiredEnvironmentVariables = [
    'DB_HOST',
    'DB_USER',
    'DB_NAME',
    'DB_PASSWORD',
    'DB_PORT',
  ];
  const missingEnvironmentVariables = requiredEnvironmentVariables.filter(
    (name) => !process.env[name]?.trim(),
  );
  if (missingEnvironmentVariables.length > 0) {
    throw new Error(
      `Missing environment variables: ${missingEnvironmentVariables.join(', ')}. ` +
      'Copy backend/.env.example to the repository root as .env and set the values.',
    );
  }

  const client = new Client({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    database: process.env.DB_NAME,
    password: process.env.DB_PASSWORD,
    port: process.env.DB_PORT,
  });

  try {
    await client.connect();
    await client.query(SQL);
    console.log('Database is ready.');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('Could not create the player table:', error);
  process.exitCode = 1;
});
