import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../api.js';
import { parseRoomCode } from '../utils/roomCode.js';

const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w342';

function getPosterUrl(posterPath) {
  return typeof posterPath === 'string' &&
    posterPath.startsWith('/') &&
    !posterPath.startsWith('//')
    ? `${TMDB_IMAGE_BASE}${posterPath}`
    : null;
}

function participantHeaders(roomCode) {
  const headers = {};
  const hostToken = sessionStorage.getItem(`watch-party.host.${roomCode}`);
  const participantToken = sessionStorage.getItem(`watch-party.participant.${roomCode}`);
  if (hostToken) headers['X-Room-Host-Token'] = hostToken;
  if (participantToken) headers['X-Room-Participant-Token'] = participantToken;
  return headers;
}

function MemoryMoviePicker({ roomCode, onMovieSelected }) {
  const [query, setQuery] = useState('');
  const [movies, setMovies] = useState([]);
  const [searchError, setSearchError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saveMessage, setSaveMessage] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [savingMovieId, setSavingMovieId] = useState(null);
  const [hasSearched, setHasSearched] = useState(false);

  async function searchMovies(event) {
    event.preventDefault();
    const searchTerm = query.trim();
    if (!searchTerm) return;

    setMovies([]);
    setSearchError('');
    setSaveError('');
    setSaveMessage('');
    setHasSearched(true);
    setIsSearching(true);
    try {
      const { movies: results } = await apiRequest(
        `/movieSearch?query=${encodeURIComponent(searchTerm)}`,
      );
      if (!Array.isArray(results)) {
        throw new Error('The movie search response was invalid.');
      }
      setMovies(results);
    } catch (error) {
      setSearchError(error.message || 'Could not search for movies.');
    } finally {
      setIsSearching(false);
    }
  }

  async function selectMovie(movie) {
    setSavingMovieId(movie.id);
    setSaveError('');
    setSaveMessage('');
    try {
      const { movie: savedMovie } = await apiRequest(
        `/room/${encodeURIComponent(roomCode)}/memory/movie`,
        {
          method: 'PATCH',
          headers: participantHeaders(roomCode),
          body: JSON.stringify({ movieId: movie.id }),
        },
      );
      if (!savedMovie || savedMovie.id === undefined) {
        throw new Error('The saved movie response was invalid.');
      }
      onMovieSelected(savedMovie);
      setSaveMessage('Movie added to this memory.');
      setMovies([]);
    } catch (error) {
      setSaveError(error.message || 'Could not add this movie to the memory.');
    } finally {
      setSavingMovieId(null);
    }
  }

  return (
    <div className="memory-wall-movie-picker">
      <h3>What did you watch?</h3>
      <form className="memory-wall-search-form" onSubmit={searchMovies}>
        <label htmlFor="memory-movie-search">Search movies</label>
        <input
          autoComplete="off"
          id="memory-movie-search"
          maxLength={100}
          onChange={(event) => {
            setQuery(event.target.value);
            setHasSearched(false);
            setMovies([]);
            setSearchError('');
          }}
          placeholder="Search movie titles"
          required
          value={query}
        />
        <button disabled={isSearching || !query.trim()} type="submit">
          {isSearching ? 'Searching…' : 'Search'}
        </button>
      </form>
      {searchError && <p className="memory-wall-error" role="alert">{searchError}</p>}
      {saveError && <p className="memory-wall-error" role="alert">{saveError}</p>}
      {saveMessage && <p aria-live="polite" className="memory-wall-save-message">{saveMessage}</p>}
      {movies.length > 0 && (
        <ul aria-label="Movie search results" aria-live="polite" className="memory-wall-search-results">
          {movies.map((movie) => {
            const posterUrl = getPosterUrl(movie.posterPath);
            return (
              <li key={movie.id}>
                {posterUrl && <img alt="" loading="lazy" src={posterUrl} />}
                <span>
                  <strong>{movie.title}</strong>
                  {movie.year && <small>{movie.year}</small>}
                </span>
                <button
                  disabled={savingMovieId !== null}
                  onClick={() => selectMovie(movie)}
                  type="button"
                >
                  {savingMovieId === movie.id ? 'Saving…' : 'Select'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {hasSearched && !isSearching && !searchError && !saveMessage && movies.length === 0 && (
        <p className="memory-wall-search-empty">No movies found for that title.</p>
      )}
    </div>
  );
}

function formatMemoryDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

function MemoryComments({ roomCode, roomName }) {
  const [isOpen, setIsOpen] = useState(false);
  const [comments, setComments] = useState([]);
  const [authorName, setAuthorName] = useState('');
  const [commentText, setCommentText] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const nameInputId = `memory-comment-name-${roomCode}`;
  const commentInputId = `memory-comment-text-${roomCode}`;

  useEffect(() => {
    if (!isOpen) return undefined;

    let active = true;
    setError('');
    setIsLoading(true);
    apiRequest(`/room/${encodeURIComponent(roomCode)}/comments`)
      .then(({ comments: roomComments }) => {
        if (!Array.isArray(roomComments)) {
          throw new Error('The comments response was invalid.');
        }
        if (active) setComments(roomComments);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || 'Could not load comments.');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, roomCode]);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      const { comment } = await apiRequest(
        `/room/${encodeURIComponent(roomCode)}/comments`,
        {
          method: 'POST',
          body: JSON.stringify({ authorName, comment: commentText }),
        },
      );
      if (!comment || typeof comment.id !== 'string') {
        throw new Error('The saved comment response was invalid.');
      }
      setComments((currentComments) => [...currentComments, comment]);
      setCommentText('');
    } catch (requestError) {
      setError(requestError.message || 'Could not post your comment.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section aria-label={`Comments on ${roomName}`} className="memory-wall-comments">
      <button
        aria-controls={`memory-comments-${roomCode}`}
        aria-expanded={isOpen}
        className="memory-wall-comment-toggle"
        onClick={() => setIsOpen((current) => !current)}
        type="button"
      >
        Comments on this memory
      </button>
      {isOpen && (
        <div className="memory-wall-comment-panel" id={`memory-comments-${roomCode}`}>
          <h3>Comments</h3>
          {isLoading && <p aria-live="polite">Loading comments…</p>}
          {error && <p className="memory-wall-error" role="alert">{error}</p>}
          {!isLoading && !error && comments.length === 0 && (
            <p className="memory-wall-no-movie">No comments yet. Be the first to comment.</p>
          )}
          {comments.length > 0 && (
            <ul aria-live="polite" className="memory-wall-comment-list">
              {comments.map((item) => (
                <li className="memory-wall-comment" key={item.id}>
                  <strong>{item.authorName}</strong>
                  <p>{item.comment}</p>
                </li>
              ))}
            </ul>
          )}
          <form className="memory-wall-comment-form" onSubmit={handleSubmit}>
            <label htmlFor={nameInputId}>Your name</label>
            <input
              autoComplete="name"
              id={nameInputId}
              maxLength={50}
              onChange={(event) => setAuthorName(event.target.value)}
              required
              type="text"
              value={authorName}
            />
            <label htmlFor={commentInputId}>Your comment</label>
            <textarea
              id={commentInputId}
              maxLength={2000}
              onChange={(event) => setCommentText(event.target.value)}
              required
              rows={3}
              value={commentText}
            />
            <button disabled={isSubmitting} type="submit">
              {isSubmitting ? 'Posting…' : 'Post comment'}
            </button>
          </form>
        </div>
      )}
    </section>
  );
}

function MemoryCard({ memory, highlighted = false, children }) {
  const posterUrl = getPosterUrl(memory.movie?.posterPath);
  const youtubeVideos = Array.isArray(memory.youtubeVideos) && memory.youtubeVideos.length > 0
    ? memory.youtubeVideos
    : memory.youtubeVideoUrl
      ? [{
        videoId: memory.youtubeVideoUrl,
        title: memory.youtubeVideoTitle,
        url: memory.youtubeVideoUrl,
      }]
      : [];

  return (
    <article
      aria-label={`${memory.roomName} room memory`}
      className={`memory-wall-card ${highlighted ? 'is-highlighted' : ''}`}
      id={highlighted ? 'highlighted-room-memory' : undefined}
    >
      {highlighted && <span className="memory-wall-highlight-label">Your room</span>}
      <header className="memory-wall-card-heading">
        <p>Watch Party memory</p>
        <time dateTime={memory.endedAt}>{formatMemoryDate(memory.endedAt)}</time>
      </header>
      <h2>{memory.roomName}</h2>
      <div className="memory-wall-members">
        <h3>Who watch-partied? </h3>
        {memory.members.length > 0 ? (
          <ul>
            {memory.members.map((name, index) => (
              <li key={`${name}-${index}`}>{name}</li>
            ))}
          </ul>
        ) : (
          <p>Member names were not recorded.</p>
        )}
      </div>
      {memory.mediaType === 'youtube' ? (
        <div className="memory-wall-movie">
          <div>
            <p className="memory-wall-movie-label">YouTube videos they watched</p>
            {youtubeVideos.length > 0 ? (
              <ol className="memory-wall-video-list">
                {youtubeVideos.map((video) => (
                  <li key={video.videoId || video.url}>
                    <a href={video.url} rel="noreferrer" target="_blank">
                      {video.title || video.url}
                    </a>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="memory-wall-no-movie">No YouTube video details are available.</p>
            )}
          </div>
        </div>
      ) : memory.movie ? (
        <div className="memory-wall-movie">
          {posterUrl && (
            <img
              alt={`${memory.movie.title} poster`}
              loading="lazy"
              src={posterUrl}
            />
          )}
          <div>
            <p className="memory-wall-movie-label">What we watched</p>
            <h3>{memory.movie.title}</h3>
            {memory.movie.year && <p>{memory.movie.year}</p>}
          </div>
        </div>
      ) : (
        <p className="memory-wall-no-movie">No movie or YouTube video has been added to this memory yet.</p>
      )}
      <MemoryComments roomCode={memory.roomCode} roomName={memory.roomName} />
      {children}
    </article>
  );
}

export function MemoryWallPage() {
  const [searchParams] = useSearchParams();
  const roomCodeParam = searchParams.get('room');
  const roomCode = roomCodeParam ? parseRoomCode(roomCodeParam) : null;
  const [memories, setMemories] = useState([]);
  const [listError, setListError] = useState('');
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [highlightedMemory, setHighlightedMemory] = useState(null);
  const [canEditMemory, setCanEditMemory] = useState(false);
  const [highlightError, setHighlightError] = useState('');
  const [isLoadingHighlight, setIsLoadingHighlight] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest('/memories')
      .then(({ memories: roomMemories }) => {
        if (!Array.isArray(roomMemories)) {
          throw new Error('The memory list response was invalid.');
        }
        if (active) setMemories(roomMemories);
      })
      .catch((error) => {
        if (active) setListError(error.message || 'Could not load room memories.');
      })
      .finally(() => {
        if (active) setIsLoadingList(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!roomCode) {
      setHighlightedMemory(null);
      setCanEditMemory(false);
      setHighlightError(roomCodeParam ? 'This room memory link is invalid.' : '');
      setIsLoadingHighlight(false);
      return undefined;
    }

    let active = true;
    setHighlightedMemory(null);
    setCanEditMemory(false);
    setHighlightError('');
    setIsLoadingHighlight(true);

    let headers;
    try {
      headers = participantHeaders(roomCode);
    } catch (error) {
      setHighlightError(error instanceof Error ? error.message : 'Room access could not be read.');
      setIsLoadingHighlight(false);
      return undefined;
    }

    apiRequest(`/room/${encodeURIComponent(roomCode)}/memory`, { headers })
      .then(({ memory, canEdit }) => {
        if (!memory || memory.roomCode !== roomCode || typeof canEdit !== 'boolean') {
          throw new Error('The room memory response was invalid.');
        }
        if (active) {
          setHighlightedMemory(memory);
          setCanEditMemory(canEdit);
        }
      })
      .catch((error) => {
        if (!active) return;
        setHighlightError(error.status === 403
          ? 'This private room memory is only available to its members.'
          : error.message || 'Could not load this room memory.');
      })
      .finally(() => {
        if (active) setIsLoadingHighlight(false);
      });

    return () => {
      active = false;
    };
  }, [roomCode, roomCodeParam]);

  const otherMemories = memories.filter((memory) => memory.roomCode !== roomCode);

  return (
    <main className="memory-wall-page">
      <div className="memory-wall-shell">
        <header className="memory-wall-header">
          <Link aria-label="Watch Party home" className="memory-wall-brand" to="/">
            Watch <span>Party</span>
          </Link>
          <Link className="memory-wall-home-link" to="/">Back to Watch Party</Link>
        </header>

        <section aria-labelledby="memory-wall-title" className="memory-wall-intro">
          <p className="memory-wall-eyebrow">Previous Parties</p>
          <h1 id="memory-wall-title">Memory Wall</h1>
          <p>A little collection of the watch parties we have shared.</p>
        </section>

        {roomCodeParam && (
          <section aria-label="Selected room memory" className="memory-wall-highlight">
            {isLoadingHighlight && <p aria-live="polite">Loading this room memory…</p>}
            {highlightError && <p className="memory-wall-error" role="alert">{highlightError}</p>}
            {highlightedMemory && (
              <MemoryCard highlighted memory={highlightedMemory}>
                {canEditMemory ? (
                  <MemoryMoviePicker
                    onMovieSelected={(movie) => {
                      setHighlightedMemory((current) => current && ({
                        ...current,
                        mediaType: 'movie',
                        movie,
                        youtubeVideos: [],
                        youtubeVideoTitle: null,
                        youtubeVideoUrl: null,
                      }));
                    }}
                    roomCode={roomCode}
                  />
                ) : (
                  <p className="memory-wall-no-movie">
                    Only the host can choose a movie for this memory.
                  </p>
                )}
              </MemoryCard>
            )}
          </section>
        )}

        <section aria-labelledby="memory-wall-list-title" className="memory-wall-list-section">
          <div className="memory-wall-list-heading">
            <div>
              <p className="memory-wall-eyebrow">From the room archives</p>
              <h2 id="memory-wall-list-title">Recent memories</h2>
            </div>
            <span>{otherMemories.length} {otherMemories.length === 1 ? 'memory' : 'memories'}</span>
          </div>

          {isLoadingList && <p aria-live="polite" className="memory-wall-message">Loading memories…</p>}
          {listError && <p className="memory-wall-error" role="alert">{listError}</p>}
          {!isLoadingList && !listError && otherMemories.length === 0 && (
            <p className="memory-wall-message">
              {roomCode
                ? 'No other public room memories to show yet.'
                : 'No public room memories yet. End a watch party to add one.'}
            </p>
          )}
          <div className="memory-wall-grid">
            {otherMemories.map((memory) => (
              <MemoryCard key={memory.roomCode} memory={memory} />
            ))}
          </div>
        </section>

        <footer className="memory-wall-attribution">
          <a href="https://www.themoviedb.org/" rel="noreferrer" target="_blank">
            TMDB
          </a>
          <span>This product uses the TMDB API but is not endorsed or certified by TMDB.</span>
        </footer>
      </div>
    </main>
  );
}
