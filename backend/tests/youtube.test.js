const assert = require('node:assert/strict');
const test = require('node:test');
const {
  fetchYouTubeVideoTitle,
  parseYouTubeVideoId,
} = require('../utils/youtube');

test('parses YouTube video URLs for metadata lookups', () => {
  assert.equal(parseYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeVideoId('https://example.com/watch?v=dQw4w9WgXcQ'), null);
});

test('fetches and bounds the YouTube title', async (t) => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const metadataUrl = new URL(url);
    const videoUrl = new URL(metadataUrl.searchParams.get('url'));
    assert.equal(metadataUrl.pathname, '/oembed');
    assert.equal(videoUrl.searchParams.get('v'), 'dQw4w9WgXcQ');
    return {
      ok: true,
      json: async () => ({ title: `  ${'A'.repeat(170)}  ` }),
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  assert.equal(await fetchYouTubeVideoTitle('dQw4w9WgXcQ'), 'A'.repeat(160));
});

test('returns no title when the video or metadata is unavailable', async (t) => {
  const originalFetch = global.fetch;
  let requests = 0;
  global.fetch = async () => {
    requests += 1;
    return { ok: false, status: 401 };
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  assert.equal(await fetchYouTubeVideoTitle('invalid'), null);
  assert.equal(await fetchYouTubeVideoTitle('dQw4w9WgXcQ'), null);
  assert.equal(requests, 1);
});
