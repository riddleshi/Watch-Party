const pool = require('./pool.js');

// Saved-memory queries called by memoryController/lifecycleController and re-exported through queries.js.

// Called by memoryController.getMemories; private rows are loaded separately after authorization.
async function getPublicMemories() {
  const { rows } = await pool.query(
    `SELECT room_code AS "roomCode", room_name AS "roomName",
            member_names AS "memberNames", ended_at AS "endedAt",
            movie_id::text AS "movieId", movie_title AS "movieTitle",
            movie_year AS "movieYear", poster_path AS "posterPath",
            media_type AS "mediaType", youtube_video_id AS "youtubeVideoId",
            youtube_video_title AS "youtubeVideoTitle",
            youtube_videos AS "youtubeVideos"
     FROM room_memories
     WHERE visibility = 'public'
     ORDER BY ended_at DESC`,
  );
  return rows;
}

// Called by memoryController and lifecycleController after route/controller access checks.
async function getRoomMemory(roomCode) {
  const { rows } = await pool.query(
    `SELECT room_code AS "roomCode", room_name AS "roomName",
            member_names AS "memberNames", ended_at AS "endedAt",
            movie_id::text AS "movieId", movie_title AS "movieTitle",
            movie_year AS "movieYear", poster_path AS "posterPath",
            media_type AS "mediaType", youtube_video_id AS "youtubeVideoId",
            youtube_video_title AS "youtubeVideoTitle",
            youtube_videos AS "youtubeVideos"
     FROM room_memories
     WHERE room_code = $1`,
    [roomCode],
  );
  return rows[0];
}

// Called by memoryController.getRoomMemoryComments after confirming a saved memory exists.
async function getRoomMemoryComments(roomCode) {
  const { rows } = await pool.query(
    `SELECT id::text AS id, author_name AS "authorName",
            comment_text AS comment, created_at AS "createdAt"
     FROM room_memory_comments
     WHERE room_code = $1
     ORDER BY created_at, id`,
    [roomCode],
  );
  return rows;
}

// Called by memoryController.addRoomMemoryComment; the INSERT-SELECT prevents orphan comments.
async function addRoomMemoryComment(roomCode, authorName, comment) {
  const { rows } = await pool.query(
    `INSERT INTO room_memory_comments (room_code, author_name, comment_text)
     SELECT room_code, $2, $3
     FROM room_memories
     WHERE room_code = $1
     RETURNING id::text AS id, author_name AS "authorName",
               comment_text AS comment, created_at AS "createdAt"`,
    [roomCode, authorName, comment],
  );
  return rows[0];
}

// Called by memoryController.setRoomMemoryMovie to replace saved YouTube/movie fields.
async function setRoomMemoryMovie(roomCode, movie) {
  const { rows } = await pool.query(
    `UPDATE room_memories
     SET media_type = 'movie', movie_id = $2, movie_title = $3,
         movie_year = $4, poster_path = $5, youtube_video_title = NULL
     WHERE room_code = $1
     RETURNING room_code`,
    [roomCode, movie.id, movie.title, movie.year, movie.posterPath],
  );
  return rows[0];
}

// Called by memoryController.setRoomMemoryMediaType to switch media without stale movie metadata.
async function setRoomMemoryMediaType(
  roomCode,
  mediaType,
  youtubeVideoId = null,
  youtubeVideoTitle = null,
) {
  const { rows } = await pool.query(
    `UPDATE room_memories
     SET media_type = $2,
         movie_id = CASE WHEN $2 = 'youtube' THEN NULL ELSE movie_id END,
         movie_title = CASE WHEN $2 = 'youtube' THEN NULL ELSE movie_title END,
         movie_year = CASE WHEN $2 = 'youtube' THEN NULL ELSE movie_year END,
         poster_path = CASE WHEN $2 = 'youtube' THEN NULL ELSE poster_path END,
         youtube_video_id = CASE
           WHEN $2 = 'youtube' THEN COALESCE(youtube_video_id, $3)
           ELSE youtube_video_id
         END,
         youtube_video_title = CASE WHEN $2 = 'youtube' THEN $4 ELSE NULL END
     WHERE room_code = $1
     RETURNING room_code`,
    [roomCode, mediaType, youtubeVideoId, youtubeVideoTitle],
  );
  return rows[0];
}

module.exports = {
  addRoomMemoryComment,
  getPublicMemories,
  getRoomMemory,
  getRoomMemoryComments,
  setRoomMemoryMediaType,
  setRoomMemoryMovie,
};
