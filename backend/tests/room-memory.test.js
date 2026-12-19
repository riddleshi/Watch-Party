const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const test = require('node:test');
const db = require('../db/queries');
const pool = require('../db/pool');
const { ensureRoomMemoryComments } = require('../db/populatedb');
const {
  getMemories,
  movieSearch,
  getRoomMemory,
  getRoomMemoryComments,
  addRoomMemoryComment,
  setRoomMemoryMediaType,
  setRoomMemoryMovie,
} = require('../controllers/roomController');
const tmdb = require('../utils/tmdb');

const privateRoom = {
  room_code: 'PRIVATE01',
  visibility: 'private',
  host_token_hash: null,
};

const privateMemory = {
  roomCode: privateRoom.room_code,
  roomName: 'Secret screening',
  memberNames: ['Host', 'Guest'],
  endedAt: new Date('2026-12-18T00:00:00Z'),
  movieId: null,
  movieTitle: null,
  movieYear: null,
  posterPath: null,
};

function responseHarness() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function makeRequest({
  roomCode = privateRoom.room_code,
  headers = {},
  body = {},
  query = {},
} = {}) {
  return {
    params: { roomCode },
    body,
    query,
    get(name) {
      return headers[name.toLowerCase()];
    },
  };
}

function stubDatabase(t, stubs) {
  const originalMethods = Object.fromEntries(
    Object.keys(stubs).map((name) => [name, db[name]]),
  );
  Object.assign(db, stubs);
  t.after(() => Object.assign(db, originalMethods));
}

async function callHandler(handler, req = {}) {
  const res = responseHarness();
  let nextError;
  await handler(req, res, (error) => {
    nextError = error;
  });
  if (nextError) throw nextError;
  return res;
}

test('public memory list response includes member and movie fields', async (t) => {
  const publicMemory = {
    ...privateMemory,
    roomCode: 'PUBLIC01',
    roomName: 'Movie night',
    movieId: '123',
    movieTitle: 'Example movie',
    movieYear: '2024',
    posterPath: '/poster.jpg',
  };
  stubDatabase(t, {
    getPublicMemories: async () => [publicMemory],
  });

  const res = await callHandler(getMemories);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.memories, [{
    roomCode: 'PUBLIC01',
    roomName: 'Movie night',
    members: ['Host', 'Guest'],
    endedAt: publicMemory.endedAt,
    mediaType: null,
    youtubeVideos: [],
    youtubeVideoTitle: null,
    youtubeVideoUrl: null,
    movie: {
      id: '123',
      title: 'Example movie',
      year: '2024',
      posterPath: '/poster.jpg',
    },
  }]);
});

test('public memory response includes a manually saved movie title without a poster', async (t) => {
  stubDatabase(t, {
    getPublicMemories: async () => [{
      ...privateMemory,
      roomCode: 'PUBLIC01',
      mediaType: 'movie',
      movieTitle: 'Unlisted film',
    }],
  });

  const res = await callHandler(getMemories);

  assert.deepEqual(res.body.memories[0].movie, {
    id: null,
    title: 'Unlisted film',
    year: null,
    posterPath: null,
  });
});

test('public memory query excludes private rooms and orders newest first', async (t) => {
  const originalQuery = pool.query;
  let sql;
  pool.query = async (statement) => {
    sql = statement;
    return { rows: [] };
  };
  t.after(() => {
    pool.query = originalQuery;
  });

  await db.getPublicMemories();

  assert.match(sql, /WHERE visibility = 'public'/);
  assert.match(sql, /ORDER BY ended_at DESC/);
  assert.match(sql, /youtube_video_title AS "youtubeVideoTitle"/);
  assert.match(sql, /youtube_videos AS "youtubeVideos"/);
});

test('public memory response includes every saved YouTube video and its title', async (t) => {
  stubDatabase(t, {
    getPublicMemories: async () => [{
      ...privateMemory,
      roomCode: 'PUBLIC01',
      mediaType: 'youtube',
      youtubeVideos: [
        { videoId: 'dQw4w9WgXcQ', title: 'First video' },
        { videoId: 'aqz-KE-bpKQ', title: 'Second video' },
      ],
    }],
  });

  const res = await callHandler(getMemories);

  assert.deepEqual(res.body.memories[0].youtubeVideos, [
    {
      videoId: 'dQw4w9WgXcQ',
      title: 'First video',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    },
    {
      videoId: 'aqz-KE-bpKQ',
      title: 'Second video',
      url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    },
  ]);
});

test('memory media type update stores the YouTube ID and title as parameters', async (t) => {
  const originalQuery = pool.query;
  let sql;
  let values;
  pool.query = async (statement, parameters) => {
    sql = statement;
    values = parameters;
    return { rows: [{ room_code: privateRoom.room_code }] };
  };
  t.after(() => {
    pool.query = originalQuery;
  });

  await db.setRoomMemoryMediaType(
    privateRoom.room_code,
    'youtube',
    'dQw4w9WgXcQ',
    'Selected video',
  );

  assert.match(sql, /SET media_type = \$2/);
  assert.match(sql, /youtube_video_id/);
  assert.match(sql, /youtube_video_title/);
  assert.deepEqual(values, [
    privateRoom.room_code,
    'youtube',
    'dQw4w9WgXcQ',
    'Selected video',
  ]);
});

test('private room memory denies requests without a member token', async (t) => {
  let memoryRead = false;
  stubDatabase(t, {
    getRoomByCode: async () => privateRoom,
    getRoomMemory: async () => {
      memoryRead = true;
      return privateMemory;
    },
  });

  const res = await callHandler(getRoomMemory, makeRequest());

  assert.equal(res.statusCode, 403);
  assert.equal(memoryRead, false);
});

test('private room member can read its memory after ending', async (t) => {
  const participantId = 'c8c883e1-e3d9-4aed-94e3-1718a2ae3149';
  const secret = 'a'.repeat(43);
  const tokenHash = await bcrypt.hash(secret, 4);
  stubDatabase(t, {
    getRoomByCode: async () => ({ ...privateRoom, ended_at: privateMemory.endedAt }),
    getRoomParticipantById: async () => ({
      participant_id: participantId,
      role: 'guest',
      token_hash: tokenHash,
      is_active: false,
    }),
    getRoomMemory: async () => privateMemory,
  });

  const res = await callHandler(getRoomMemory, makeRequest({
    headers: {
      'x-room-participant-token': `${participantId}.${secret}`,
    },
  }));

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.canEdit, false);
  assert.equal(res.body.memory.roomName, 'Secret screening');
  assert.deepEqual(res.body.memory.members, ['Host', 'Guest']);
  assert.equal(res.body.memory.movie, null);
});

test('comments can be read publicly even for a private room memory', async (t) => {
  const comments = [{
    id: '1',
    authorName: 'A viewer',
    comment: 'Great movie night!',
    createdAt: new Date('2026-12-18T01:00:00Z'),
  }];
  stubDatabase(t, {
    getRoomMemory: async () => privateMemory,
    getRoomMemoryComments: async () => comments,
  });

  const res = await callHandler(getRoomMemoryComments, makeRequest());

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.comments, comments);
});

test('a commenter can add a named comment to an existing memory', async (t) => {
  let inserted;
  stubDatabase(t, {
    getRoomMemory: async () => privateMemory,
    addRoomMemoryComment: async (...values) => {
      inserted = values;
      return {
        id: '2',
        authorName: values[1],
        comment: values[2],
        createdAt: new Date('2026-12-18T02:00:00Z'),
      };
    },
  });

  const res = await callHandler(addRoomMemoryComment, makeRequest({
    body: { authorName: '  Sam  ', comment: '  Wonderful party!  ' },
  }));

  assert.equal(res.statusCode, 201);
  assert.deepEqual(inserted, [privateRoom.room_code, 'Sam', 'Wonderful party!']);
  assert.equal(res.body.comment.authorName, 'Sam');
  assert.equal(res.body.comment.comment, 'Wonderful party!');
});

test('memory comment validation rejects blank and overlong entries', async (t) => {
  let databaseCalled = false;
  stubDatabase(t, {
    getRoomMemory: async () => {
      databaseCalled = true;
      return privateMemory;
    },
  });

  const blankComment = await callHandler(addRoomMemoryComment, makeRequest({
    body: { authorName: 'Sam', comment: '   ' },
  }));
  const longName = await callHandler(addRoomMemoryComment, makeRequest({
    body: { authorName: 'S'.repeat(51), comment: 'A comment' },
  }));

  assert.equal(blankComment.statusCode, 400);
  assert.equal(longName.statusCode, 400);
  assert.equal(databaseCalled, false);
});

test('memory comment queries parameterize room and comment values', async (t) => {
  const originalQuery = pool.query;
  const calls = [];
  pool.query = async (statement, values) => {
    calls.push({ statement, values });
    return { rows: [{ id: '3', authorName: 'Sam', comment: 'Nice', createdAt: new Date() }] };
  };
  t.after(() => {
    pool.query = originalQuery;
  });

  await db.getRoomMemoryComments(privateRoom.room_code);
  await db.addRoomMemoryComment(privateRoom.room_code, 'Sam', 'Nice');

  assert.match(calls[0].statement, /WHERE room_code = \$1/);
  assert.deepEqual(calls[0].values, [privateRoom.room_code]);
  assert.match(calls[1].statement, /SELECT room_code, \$2, \$3/);
  assert.deepEqual(calls[1].values, [privateRoom.room_code, 'Sam', 'Nice']);
});

test('comment table setup is idempotent and can run during API startup', async () => {
  let sql;
  await ensureRoomMemoryComments({
    query: async (statement) => {
      sql = statement;
    },
  });

  assert.match(sql, /CREATE TABLE IF NOT EXISTS room_memory_comments/);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS room_memory_comments_room_created_idx/);
});

test('private room host token can read its memory', async (t) => {
  const hostToken = 'test-host-token';
  const hostTokenHash = await bcrypt.hash(hostToken, 4);
  stubDatabase(t, {
    getRoomByCode: async () => ({ ...privateRoom, host_token_hash: hostTokenHash }),
    getRoomMemory: async () => privateMemory,
  });

  const res = await callHandler(getRoomMemory, makeRequest({
    headers: { 'x-room-host-token': hostToken },
  }));

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.canEdit, true);
  assert.equal(res.body.memory.roomCode, privateRoom.room_code);
});

test('public room memory can be read without a token', async (t) => {
  stubDatabase(t, {
    getRoomByCode: async () => ({ ...privateRoom, visibility: 'public' }),
    getRoomMemory: async () => privateMemory,
  });

  const res = await callHandler(getRoomMemory, makeRequest());

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.canEdit, false);
  assert.equal(res.body.memory.roomCode, privateRoom.room_code);
});

test('comments can be read for an existing room memory', async (t) => {
  const comments = [{
    id: '1',
    authorName: 'A viewer',
    comment: 'Great movie night!',
    createdAt: new Date('2026-12-18T01:00:00Z'),
  }];
  stubDatabase(t, {
    getRoomMemory: async () => privateMemory,
    getRoomMemoryComments: async () => comments,
  });

  const res = await callHandler(getRoomMemoryComments, makeRequest());

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.comments, comments);
});

test('a commenter can add a trimmed comment to an existing memory', async (t) => {
  let inserted;
  stubDatabase(t, {
    getRoomMemory: async () => privateMemory,
    addRoomMemoryComment: async (...values) => {
      inserted = values;
      return {
        id: '2',
        authorName: values[1],
        comment: values[2],
        createdAt: new Date('2026-12-18T02:00:00Z'),
      };
    },
  });

  const res = await callHandler(addRoomMemoryComment, makeRequest({
    body: { authorName: '  Sam  ', comment: '  Wonderful party!  ' },
  }));

  assert.equal(res.statusCode, 201);
  assert.deepEqual(inserted, [privateRoom.room_code, 'Sam', 'Wonderful party!']);
  assert.equal(res.body.comment.authorName, 'Sam');
  assert.equal(res.body.comment.comment, 'Wonderful party!');
});

test('memory comment validation rejects blank and overlong entries before querying', async (t) => {
  let databaseCalled = false;
  stubDatabase(t, {
    getRoomMemory: async () => {
      databaseCalled = true;
      return privateMemory;
    },
  });

  const blankComment = await callHandler(addRoomMemoryComment, makeRequest({
    body: { authorName: 'Sam', comment: '   ' },
  }));
  const longName = await callHandler(addRoomMemoryComment, makeRequest({
    body: { authorName: 'S'.repeat(51), comment: 'A comment' },
  }));

  assert.equal(blankComment.statusCode, 400);
  assert.equal(longName.statusCode, 400);
  assert.equal(databaseCalled, false);
});

test('memory comment queries parameterize names, comments, and room codes', async (t) => {
  const originalQuery = pool.query;
  const calls = [];
  pool.query = async (statement, values) => {
    calls.push({ statement, values });
    return {
      rows: [{
        id: '3',
        authorName: 'Sam',
        comment: 'Nice',
        createdAt: new Date(),
      }],
    };
  };
  t.after(() => {
    pool.query = originalQuery;
  });

  await db.getRoomMemoryComments('ROOM01');
  await db.addRoomMemoryComment('ROOM01', 'Sam', 'Nice');

  assert.match(calls[0].statement, /WHERE room_code = \$1/);
  assert.deepEqual(calls[0].values, ['ROOM01']);
  assert.match(calls[1].statement, /SELECT room_code, \$2, \$3/);
  assert.deepEqual(calls[1].values, ['ROOM01', 'Sam', 'Nice']);
});

test('movie search validates the query and returns service configuration errors', async (t) => {
  const originalToken = process.env.TMDB_READ_ACCESS_TOKEN;
  delete process.env.TMDB_READ_ACCESS_TOKEN;
  t.after(() => {
    if (originalToken === undefined) delete process.env.TMDB_READ_ACCESS_TOKEN;
    else process.env.TMDB_READ_ACCESS_TOKEN = originalToken;
  });

  const missingQuery = await callHandler(movieSearch, { query: {} });
  const missingToken = await callHandler(movieSearch, { query: { query: 'film' } });

  assert.equal(missingQuery.statusCode, 400);
  assert.equal(missingToken.statusCode, 503);
});

test('a guest cannot add a movie to the room memory', async (t) => {
  const participantId = 'c8c883e1-e3d9-4aed-94e3-1718a2ae3149';
  const secret = 'b'.repeat(43);
  const tokenHash = await bcrypt.hash(secret, 4);
  const movie = {
    id: 42,
    title: 'Selected film',
    year: '1999',
    posterPath: '/selected-film.jpg',
  };
  const originalGetMovieById = tmdb.getMovieById;
  tmdb.getMovieById = async (movieId) => {
    assert.equal(movieId, 42);
    return movie;
  };
  t.after(() => {
    tmdb.getMovieById = originalGetMovieById;
  });
  let savedMovie = null;
  stubDatabase(t, {
    getRoomByCode: async () => ({ ...privateRoom, ended_at: privateMemory.endedAt }),
    getRoomParticipantById: async () => ({
      participant_id: participantId,
      role: 'guest',
      token_hash: tokenHash,
    }),
    getRoomMemory: async () => privateMemory,
    setRoomMemoryMovie: async (_roomCode, selectedMovie) => {
      savedMovie = selectedMovie;
      return { room_code: privateRoom.room_code };
    },
  });

  const res = await callHandler(setRoomMemoryMovie, makeRequest({
    headers: {
      'x-room-participant-token': `${participantId}.${secret}`,
    },
    body: { movieId: 42 },
  }));

  assert.equal(res.statusCode, 403);
  assert.equal(savedMovie, null);
});

test('the host can choose YouTube and save the video title', async (t) => {
  const hostToken = 'test-host-token';
  const hostTokenHash = await bcrypt.hash(hostToken, 4);
  const memory = {
    ...privateMemory,
    youtubeVideoId: 'dQw4w9WgXcQ',
  };
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    assert.equal(new URL(url).pathname, '/oembed');
    return {
      ok: true,
      json: async () => ({ title: 'Selected YouTube video' }),
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
  });
  let savedMedia;
  stubDatabase(t, {
    getRoomByCode: async () => ({ ...privateRoom, host_token_hash: hostTokenHash }),
    getRoomMemory: async () => memory,
    setRoomMemoryMediaType: async (...args) => {
      savedMedia = args;
      return { room_code: privateRoom.room_code };
    },
  });

  const res = await callHandler(setRoomMemoryMediaType, makeRequest({
    headers: { 'x-room-host-token': hostToken },
    body: { mediaType: 'youtube' },
  }));

  assert.equal(res.statusCode, 200);
  assert.deepEqual(savedMedia, [
    privateRoom.room_code,
    'youtube',
    'dQw4w9WgXcQ',
    'Selected YouTube video',
  ]);
  assert.equal(res.body.memory.mediaType, 'youtube');
  assert.equal(res.body.memory.youtubeVideoTitle, 'Selected YouTube video');
  assert.equal(res.body.memory.youtubeVideoUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
});

test('YouTube memories fall back to their video link when no title is available', async (t) => {
  const hostToken = 'test-host-token';
  const hostTokenHash = await bcrypt.hash(hostToken, 4);
  const memory = {
    ...privateMemory,
    youtubeVideoId: 'dQw4w9WgXcQ',
  };
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: false });
  t.after(() => {
    global.fetch = originalFetch;
  });
  stubDatabase(t, {
    getRoomByCode: async () => ({ ...privateRoom, host_token_hash: hostTokenHash }),
    getRoomMemory: async () => memory,
    setRoomMemoryMediaType: async () => ({ room_code: privateRoom.room_code }),
  });

  const res = await callHandler(setRoomMemoryMediaType, makeRequest({
    headers: { 'x-room-host-token': hostToken },
    body: { mediaType: 'youtube' },
  }));

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.memory.youtubeVideoTitle, null);
  assert.equal(res.body.memory.youtubeVideoUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
});

test('movie titles can be saved without a TMDB result or poster', async (t) => {
  const hostToken = 'test-host-token';
  const hostTokenHash = await bcrypt.hash(hostToken, 4);
  let savedMovie;
  stubDatabase(t, {
    getRoomByCode: async () => ({ ...privateRoom, host_token_hash: hostTokenHash }),
    getRoomMemory: async () => privateMemory,
    setRoomMemoryMovie: async (_roomCode, movie) => {
      savedMovie = movie;
      return { room_code: privateRoom.room_code };
    },
  });

  const res = await callHandler(setRoomMemoryMovie, makeRequest({
    headers: { 'x-room-host-token': hostToken },
    body: { movieTitle: 'A movie not in TMDB' },
  }));

  assert.equal(res.statusCode, 200);
  assert.deepEqual(savedMovie, {
    id: null,
    title: 'A movie not in TMDB',
    year: null,
    posterPath: null,
  });
  assert.deepEqual(res.body.movie, savedMovie);
});

test('movie selection rejects non-members and invalid movie identifiers', async (t) => {
  let movieFetched = false;
  const originalGetMovieById = tmdb.getMovieById;
  tmdb.getMovieById = async () => {
    movieFetched = true;
    return {};
  };
  t.after(() => {
    tmdb.getMovieById = originalGetMovieById;
  });
  stubDatabase(t, {
    getRoomByCode: async () => ({ ...privateRoom, visibility: 'public' }),
    getRoomMemory: async () => privateMemory,
  });

  const nonMember = await callHandler(setRoomMemoryMovie, makeRequest({
    body: { movieId: 42 },
  }));
  const invalidMovieId = await callHandler(setRoomMemoryMovie, makeRequest({
    headers: { 'x-room-host-token': 'invalid-token' },
    body: { movieId: -1 },
  }));

  assert.equal(nonMember.statusCode, 403);
  assert.equal(invalidMovieId.statusCode, 400);
  assert.equal(movieFetched, false);
});
