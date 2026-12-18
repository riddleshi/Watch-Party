import assert from 'node:assert/strict';
import test from 'node:test';
import { apiRequest } from '../api.js';

test('API helper explains HTML 404 responses instead of exposing a JSON parse error', async (t) => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    status: 404,
    headers: { get: () => 'text/html; charset=utf-8' },
  });
  t.after(() => {
    global.fetch = originalFetch;
  });

  await assert.rejects(
    apiRequest('/room/TEST01/comments'),
    /API endpoint was not found/,
  );
});
