import assert from 'node:assert/strict';
import test from 'node:test';
import { readRecentRoom, saveRecentRoom } from './recentRoom.js';

function createStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

test('stores a minimal recent-room shortcut without credentials', () => {
  const storage = createStorage();
  saveRecentRoom(storage, {
    roomCode: 'ab12cd',
    name: 'Movie night',
    role: 'viewer',
  });

  assert.deepEqual(readRecentRoom(storage), {
    roomCode: 'AB12CD',
    name: 'Movie night',
    role: 'viewer',
  });
});

test('ignores malformed recent-room shortcuts', () => {
  const storage = createStorage();
  storage.setItem('watch-party.recent-room', '{invalid');
  assert.equal(readRecentRoom(storage), null);

  storage.setItem('watch-party.recent-room', JSON.stringify({
    roomCode: 'not a room code',
    role: 'viewer',
  }));
  assert.equal(readRecentRoom(storage), null);
});
