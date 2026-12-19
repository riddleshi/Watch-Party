const { Client } = require('pg');
require('dotenv').config({ path: require('node:path').join(__dirname, '..', '..', '.env') });

const SQL = `
CREATE TABLE IF NOT EXISTS player (
  id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  username VARCHAR(255) NOT NULL UNIQUE,
  email VARCHAR(255) NOT NULL UNIQUE,
  password VARCHAR(255) NOT NULL,
  display_name VARCHAR(80),
  avatar_url TEXT
);

ALTER TABLE player ADD COLUMN IF NOT EXISTS display_name VARCHAR(80);
ALTER TABLE player ADD COLUMN IF NOT EXISTS avatar_url TEXT;
UPDATE player SET display_name = username WHERE display_name IS NULL;

CREATE TABLE IF NOT EXISTS rooms (
  room_code VARCHAR(10) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description TEXT,
  visibility VARCHAR(10) NOT NULL CHECK (visibility IN ('public', 'private')),
  password_hash VARCHAR(255),
  host_token_hash VARCHAR(255),
  max_participants INTEGER NOT NULL CHECK (max_participants BETWEEN 2 AND 10),
  playback_control VARCHAR(10) NOT NULL CHECK (playback_control IN ('host', 'everyone')),
  source_type VARCHAR(10) NOT NULL CHECK (source_type IN ('laptop', 'link')),
  source_url TEXT,
  host_name VARCHAR(255) NOT NULL,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  join_locked BOOLEAN NOT NULL DEFAULT FALSE,
  playback_state JSONB NOT NULL DEFAULT '{"videoId":null,"position":0,"isPlaying":false,"updatedAt":0,"playlist":[]}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE rooms ADD COLUMN IF NOT EXISTS source_url TEXT;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS host_token_hash VARCHAR(255);
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS join_locked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS playback_state JSONB NOT NULL DEFAULT '{"videoId":null,"position":0,"isPlaying":false,"updatedAt":0,"playlist":[]}'::jsonb;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS room_participants (
  participant_id UUID PRIMARY KEY,
  room_code VARCHAR(10) NOT NULL REFERENCES rooms(room_code) ON DELETE CASCADE,
  display_name VARCHAR(255) NOT NULL,
  normalized_name VARCHAR(255) NOT NULL,
  role VARCHAR(10) NOT NULL CHECK (role IN ('host', 'guest')),
  token_hash VARCHAR(255),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE room_participants ADD COLUMN IF NOT EXISTS player_id INTEGER REFERENCES player(id) ON DELETE SET NULL;
ALTER TABLE room_participants ADD COLUMN IF NOT EXISTS is_online BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS room_participants_active_name_uq
  ON room_participants (room_code, normalized_name)
  WHERE is_active = TRUE;

INSERT INTO room_participants (
  participant_id, room_code, display_name, normalized_name, role, token_hash, is_active
)
SELECT
  md5(random()::text || room.room_code || clock_timestamp()::text)::uuid,
  room.room_code,
  room.host_name,
  lower(trim(room.host_name)),
  'host',
  room.host_token_hash,
  TRUE
FROM rooms AS room
WHERE NOT EXISTS (
  SELECT 1
  FROM room_participants AS participant
  WHERE participant.room_code = room.room_code
    AND participant.role = 'host'
);

CREATE TABLE IF NOT EXISTS room_memories (
  room_code VARCHAR(10) PRIMARY KEY REFERENCES rooms(room_code) ON DELETE CASCADE,
  room_name VARCHAR(100) NOT NULL,
  visibility VARCHAR(10) NOT NULL CHECK (visibility IN ('public', 'private')),
  member_names JSONB NOT NULL DEFAULT '[]'::jsonb,
  ended_at TIMESTAMPTZ NOT NULL,
  movie_id BIGINT,
  movie_title TEXT,
  movie_year VARCHAR(4),
  poster_path TEXT
);

CREATE TABLE IF NOT EXISTS room_memory_comments (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  room_code VARCHAR(10) NOT NULL REFERENCES room_memories(room_code) ON DELETE CASCADE,
  author_name VARCHAR(50) NOT NULL,
  comment_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS room_memory_comments_room_created_idx
  ON room_memory_comments (room_code, created_at, id);

CREATE INDEX IF NOT EXISTS room_memories_ended_at_idx
  ON room_memories (ended_at DESC);

CREATE TABLE IF NOT EXISTS friend_requests (
  id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  requester_id INTEGER NOT NULL REFERENCES player(id) ON DELETE CASCADE,
  recipient_id INTEGER NOT NULL REFERENCES player(id) ON DELETE CASCADE,
  status VARCHAR(10) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (requester_id <> recipient_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS friend_requests_pending_pair_uq
  ON friend_requests (
    LEAST(requester_id, recipient_id),
    GREATEST(requester_id, recipient_id)
  )
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS friendships (
  player_id INTEGER NOT NULL REFERENCES player(id) ON DELETE CASCADE,
  friend_id INTEGER NOT NULL REFERENCES player(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (player_id, friend_id),
  CHECK (player_id <> friend_id)
);

CREATE TABLE IF NOT EXISTS watch_history (
  id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  player_id INTEGER NOT NULL REFERENCES player(id) ON DELETE CASCADE,
  room_code VARCHAR(10) NOT NULL REFERENCES rooms(room_code) ON DELETE CASCADE,
  room_name VARCHAR(100) NOT NULL,
  video_title TEXT,
  video_url TEXT,
  participants JSONB NOT NULL DEFAULT '[]'::jsonb,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  ended_at TIMESTAMPTZ NOT NULL,
  UNIQUE (player_id, room_code)
);

CREATE INDEX IF NOT EXISTS watch_history_player_ended_idx
  ON watch_history (player_id, ended_at DESC);

CREATE TABLE IF NOT EXISTS friend_room_invites (
  id INTEGER PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  room_code VARCHAR(10) NOT NULL REFERENCES rooms(room_code) ON DELETE CASCADE,
  inviter_id INTEGER NOT NULL REFERENCES player(id) ON DELETE CASCADE,
  invitee_id INTEGER NOT NULL REFERENCES player(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  CHECK (inviter_id <> invitee_id)
);

CREATE INDEX IF NOT EXISTS friend_room_invites_pending_idx
  ON friend_room_invites (invitee_id, expires_at)
  WHERE consumed_at IS NULL;
`;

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
