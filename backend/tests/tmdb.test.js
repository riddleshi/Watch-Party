const assert = require('node:assert/strict');
const test = require('node:test');
const {
  getMovieById,
  searchMovies,
} = require('../utils/tmdb');

function useToken(t, token = 'test-tmdb-read-token') {
  const originalToken = process.env.TMDB_READ_ACCESS_TOKEN;
  if (token === null) delete process.env.TMDB_READ_ACCESS_TOKEN;
  else process.env.TMDB_READ_ACCESS_TOKEN = token;
  t.after(() => {
    if (originalToken === undefined) delete process.env.TMDB_READ_ACCESS_TOKEN;
    else process.env.TMDB_READ_ACCESS_TOKEN = originalToken;
  });
}

test('movie search sends a bearer token and returns at most five mapped results', async (t) => {
  useToken(t);
  const originalFetch = global.fetch;
  let requestUrl;
  global.fetch = async (url, options) => {
    requestUrl = new URL(url);
    assert.equal(options.headers.Authorization, 'Bearer test-tmdb-read-token');
    assert.equal(options.headers.Accept, 'application/json');
    return {
      ok: true,
      json: async () => ({
        results: Array.from({ length: 7 }, (_item, index) => ({
          id: index + 1,
          title: `Film ${index + 1}`,
          release_date: '2024-06-01',
          poster_path: `/film-${index + 1}.jpg`,
        })),
      }),
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  const movies = await searchMovies('sample film');

  assert.equal(requestUrl.pathname, '/3/search/movie');
  assert.equal(requestUrl.searchParams.get('query'), 'sample film');
  assert.equal(movies.length, 5);
  assert.deepEqual(movies[0], {
    id: 1,
    title: 'Film 1',
    year: '2024',
    posterPath: '/film-1.jpg',
  });
});

test('movie search reports missing token without making a request', async (t) => {
  useToken(t, null);
  const originalFetch = global.fetch;
  let requested = false;
  global.fetch = async () => {
    requested = true;
    throw new Error('Fetch should not run when the token is missing.');
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  await assert.rejects(searchMovies('sample'), (error) => error.status === 503);
  assert.equal(requested, false);
});

test('TMDB API failures and timeouts return explicit service errors', async (t) => {
  useToken(t);
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
  });
  global.fetch = async () => ({ ok: false, status: 500 });
  await assert.rejects(searchMovies('sample'), (error) => error.status === 502);

  global.fetch = async (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      const error = new Error('Request aborted.');
      error.name = 'AbortError';
      reject(error);
    }, { once: true });
  });
  await assert.rejects(searchMovies('sample'), (error) => error.status === 504);
});

test('movie detail lookup maps TMDB fields for saving', async (t) => {
  useToken(t);
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    assert.equal(new URL(url).pathname, '/3/movie/42');
    return {
      ok: true,
      json: async () => ({
        id: 42,
        title: 'Selected film',
        release_date: '1999-10-15',
        poster_path: '/selected-film.jpg',
      }),
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  assert.deepEqual(await getMovieById(42), {
    id: 42,
    title: 'Selected film',
    year: '1999',
    posterPath: '/selected-film.jpg',
  });
});
