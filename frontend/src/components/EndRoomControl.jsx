import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiRequest } from '../api.js';

export function EndRoomControl({
  buttonLabel = 'End room',
  className,
  hostToken,
  roomCode,
}) {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState('question');
  const [query, setQuery] = useState('');
  const [movies, setMovies] = useState([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [isEndingRoom, setIsEndingRoom] = useState(false);
  const [error, setError] = useState('');

  function closeDialog() {
    if (isEndingRoom) return;
    setIsOpen(false);
    setStep('question');
    setQuery('');
    setMovies([]);
    setHasSearched(false);
    setError('');
  }

  async function endRoom(memoryChoice) {
    setIsEndingRoom(true);
    setError('');
    try {
      if (memoryChoice) {
        sessionStorage.setItem(`watch-party.host.${roomCode}`, hostToken);
      }
      const result = await apiRequest(`/room/${encodeURIComponent(roomCode)}/terminate`, {
        method: 'POST',
        headers: { 'X-Room-Host-Token': hostToken },
        body: JSON.stringify({
          addToMemory: Boolean(memoryChoice),
          ...(memoryChoice || {}),
        }),
      });
      const redirectTo = typeof result.redirectTo === 'string'
        ? result.redirectTo
        : result.memoryAdded
          ? `/memory-wall?room=${encodeURIComponent(roomCode)}`
          : '/memory-wall';
      navigate(redirectTo, { replace: true });
    } catch (requestError) {
      setError(requestError.message || 'Could not end this room.');
      setIsEndingRoom(false);
    }
  }

  async function searchMovies(event) {
    event.preventDefault();
    const searchTerm = query.trim();
    if (!searchTerm) return;

    setMovies([]);
    setHasSearched(true);
    setError('');
    setIsSearching(true);
    try {
      const { movies: results } = await apiRequest(
        `/movieSearch?query=${encodeURIComponent(searchTerm)}`,
      );
      if (!Array.isArray(results)) {
        throw new Error('The movie search response was invalid.');
      }
      setMovies(results);
    } catch (searchError) {
      setError(searchError.message || 'Could not search for movies.');
    } finally {
      setIsSearching(false);
    }
  }

  if (!hostToken || !roomCode) return null;

  return (
    <>
      <button
        className={className}
        disabled={isEndingRoom}
        onClick={() => {
          setIsOpen(true);
          setStep('question');
          setError('');
        }}
        type="button"
      >
        {isEndingRoom ? 'Ending room…' : buttonLabel}
      </button>
      {isOpen && (
        <div className="end-room-dialog-backdrop">
          <section
            aria-labelledby="end-room-dialog-title"
            aria-modal="true"
            className="end-room-dialog"
            role="dialog"
          >
            {step === 'question' && (
              <>
                <h2 id="end-room-dialog-title">Do you want to add to the memory wall?</h2>
                <p>Either choice will end the room and send everyone out.</p>
                <div className="end-room-dialog-actions">
                  <button
                    disabled={isEndingRoom}
                    onClick={() => setStep('media')}
                    type="button"
                  >
                    Yes
                  </button>
                  <button
                    className="end-room-dialog-secondary"
                    disabled={isEndingRoom}
                    onClick={() => endRoom(null)}
                    type="button"
                  >
                    No, end without a memory
                  </button>
                  <button
                    className="end-room-dialog-cancel"
                    disabled={isEndingRoom}
                    onClick={closeDialog}
                    type="button"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
            {step === 'media' && (
              <>
                <h2 id="end-room-dialog-title">Did you watch a movie or YouTube videos?</h2>
                <p>Choose what the host should add to the room memory.</p>
                <div className="end-room-dialog-actions">
                  <button
                    disabled={isEndingRoom}
                    onClick={() => endRoom({ mediaType: 'youtube' })}
                    type="button"
                  >
                    YouTube videos
                  </button>
                  <button
                    disabled={isEndingRoom}
                    onClick={() => {
                      setStep('movie');
                      setError('');
                    }}
                    type="button"
                  >
                    Movie
                  </button>
                  <button
                    className="end-room-dialog-cancel"
                    disabled={isEndingRoom}
                    onClick={closeDialog}
                    type="button"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
            {step === 'movie' && (
              <>
                <h2 id="end-room-dialog-title">Choose the movie</h2>
                <form className="end-room-movie-search" onSubmit={searchMovies}>
                  <label htmlFor="end-room-movie-search-input">Search movies</label>
                  <input
                    autoComplete="off"
                    id="end-room-movie-search-input"
                    maxLength={100}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setMovies([]);
                      setHasSearched(false);
                      setError('');
                    }}
                    placeholder="Search movie titles"
                    required
                    value={query}
                  />
                  <button disabled={isSearching || !query.trim()} type="submit">
                    {isSearching ? 'Searching…' : 'Search'}
                  </button>
                </form>
                {error && <p className="end-room-dialog-error" role="alert">{error}</p>}
                {movies.length > 0 && (
                  <ul aria-label="Movie search results" className="end-room-movie-results">
                    {movies.map((movie) => (
                      <li key={movie.id}>
                        {movie.posterPath && (
                          <img
                            alt=""
                            src={`https://image.tmdb.org/t/p/w92${movie.posterPath}`}
                          />
                        )}
                        <span>
                          <strong>{movie.title}</strong>
                          {movie.year && <small>{movie.year}</small>}
                        </span>
                        <button
                          disabled={isEndingRoom}
                          onClick={() => endRoom({
                            mediaType: 'movie',
                            movieId: movie.id,
                          })}
                          type="button"
                        >
                          End with this movie
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {hasSearched && !isSearching && !error && movies.length === 0 && (
                  <div className="end-room-no-movies">
                    <p>No movies found. Add “{query.trim()}” without a poster?</p>
                    <button
                      disabled={isEndingRoom}
                      onClick={() => endRoom({
                        mediaType: 'movie',
                        movieTitle: query.trim(),
                      })}
                      type="button"
                    >
                      End and add this title
                    </button>
                  </div>
                )}
                <div className="end-room-dialog-actions">
                  <button
                    className="end-room-dialog-secondary"
                    disabled={isEndingRoom}
                    onClick={() => {
                      setStep('media');
                      setError('');
                    }}
                    type="button"
                  >
                    Back
                  </button>
                  <button
                    className="end-room-dialog-cancel"
                    disabled={isEndingRoom}
                    onClick={closeDialog}
                    type="button"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
            {step !== 'movie' && error && (
              <p className="end-room-dialog-error" role="alert">{error}</p>
            )}
            {isEndingRoom && <p aria-live="polite">Ending room and saving memory…</p>}
          </section>
        </div>
      )}
    </>
  );
}
