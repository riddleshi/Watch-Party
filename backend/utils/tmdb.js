const TMDB_API_BASE = 'https://api.themoviedb.org/3/';
const TMDB_REQUEST_TIMEOUT_MS = 5000;

class TmdbError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'TmdbError';
    this.status = status;
  }
}

// the function below works the following way: 
// 1. It takes a path and optional parameters.
// 2. It constructs a URL with the base API URL and the provided path.
// 3. It adds the provided parameters to the URL's search parameters.
// 4. It makes a GET request to the constructed URL with the appropriate headers.
// 5. If the response is not successful, it throws a TmdbError.
// 6. If the response is successful, it attempts to parse the JSON.
// 7. If parsing fails, it throws a TmdbError.
// 8. If parsing succeeds, it returns the parsed data.
// and where is this tmdberror? it is defined at the top of the file as a custom error class 
// that extends the built-in Error class. It takes a status code and a message as parameters 
// and sets them as properties on the error instance. 
// This allows for more specific error handling related to TMDB API requests.
async function requestTmdb(path, params = {}) {
  const token = process.env.TMDB_READ_ACCESS_TOKEN?.trim();
  if (!token) {
    throw new TmdbError(503, 'Movie search is not configured right now.');
  }

  const url = new URL(path, TMDB_API_BASE);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TMDB_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new TmdbError(502, 'TMDB could not provide movie data right now.');
    }

    try {
      return await response.json();
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new TmdbError(502, 'TMDB returned invalid movie data.');
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof TmdbError) throw error;
    if (error?.name === 'AbortError') {
      throw new TmdbError(504, 'TMDB took too long to respond. Please try again.');
    }
    if (error instanceof TypeError) {
      throw new TmdbError(502, 'TMDB could not be reached. Please try again.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function mapMovie(movie) {
  if (
    !Number.isSafeInteger(movie?.id) ||
    movie.id <= 0 ||
    typeof movie.title !== 'string' ||
    !movie.title.trim()
  ) {
    return null;
  }
  const releaseDate = typeof movie.release_date === 'string' ? movie.release_date : '';
  const year = /^\d{4}/.exec(releaseDate)?.[0] ?? null;
  const posterPath = typeof movie.poster_path === 'string' &&
    movie.poster_path.startsWith('/') &&
    !movie.poster_path.startsWith('//')
    ? movie.poster_path
    : null;

  return {
    id: movie.id,
    title: movie.title.trim().slice(0, 200),
    year,
    posterPath,
  };
}

async function searchMovies(query) {
  const data = await requestTmdb('search/movie', { query });
  return Array.isArray(data?.results)
    ? data.results.slice(0, 5).map(mapMovie).filter(Boolean)
    : [];
}

async function getMovieById(movieId) {
  const data = await requestTmdb(`movie/${movieId}`);
  const movie = mapMovie(data);
  if (!movie) {
    throw new TmdbError(502, 'TMDB returned invalid movie data.');
  }
  return movie;
}

module.exports = {
  TmdbError,
  getMovieById,
  searchMovies,
};
