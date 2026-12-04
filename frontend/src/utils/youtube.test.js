import assert from 'node:assert/strict';
import test from 'node:test';
import { parseYouTubeVideo } from './youtube.js';

test('parses standard, short, embed, and shorts YouTube URLs', () => {
  const videoId = 'dQw4w9WgXcQ';
  for (const url of [
    `https://www.youtube.com/watch?v=${videoId}&list=PL123`,
    `https://youtu.be/${videoId}?t=30`,
    `https://www.youtube.com/embed/${videoId}`,
    `https://youtube.com/shorts/${videoId}`,
  ]) {
    assert.equal(parseYouTubeVideo(url)?.videoId, videoId);
  }
});

test('rejects non-YouTube URLs, playlist-only links, and malformed video IDs', () => {
  assert.equal(parseYouTubeVideo('https://example.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(parseYouTubeVideo('https://youtube.com/playlist?list=PL123'), null);
  assert.equal(parseYouTubeVideo('https://youtu.be/invalid'), null);
  assert.equal(parseYouTubeVideo('not a url'), null);
});
