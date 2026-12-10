const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isHostRoom,
  isValidDisplayName,
  isValidRoomInput,
  roomResponse,
} = require('../controllers/roomController');

const validRoom = {
  name: 'Movie night',
  visibility: 'public',
  maxParticipants: 2,
  playbackControl: 'host',
  sourceType: 'link',
  sourceUrl: 'not validated here',
  hostName: 'Alex',
};

test('room validation accepts valid public and private rooms', () => {
  assert.equal(isValidRoomInput(validRoom), true);
  assert.equal(isValidRoomInput({
    ...validRoom,
    visibility: 'private',
    password: 'secret1',
  }), true);
});

test('room validation rejects missing names, invalid participant limits, and short private passwords', () => {
  assert.equal(isValidRoomInput({ ...validRoom, name: '  ' }), false);
  assert.equal(isValidRoomInput({ ...validRoom, maxParticipants: 11 }), false);
  assert.equal(isValidRoomInput({
    ...validRoom,
    visibility: 'private',
    password: 'short',
  }), false);
});

test('display names are required, bounded, and reject control characters', () => {
  assert.equal(isValidDisplayName('Viewer 1'), true);
  assert.equal(isValidDisplayName('  '), false);
  assert.equal(isValidDisplayName('x'.repeat(51)), false);
  assert.equal(isValidDisplayName('name\nforged'), false);
});

test('only the matching host credential authorizes host access', async () => {
  const bcrypt = require('bcryptjs');
  const room = { host_token_hash: await bcrypt.hash('correct-host-secret', 4) };
  assert.equal(await isHostRoom({ get: () => 'correct-host-secret' }, room), true);
  assert.equal(await isHostRoom({ get: () => 'wrong-secret' }, room), false);
  assert.equal(await isHostRoom({ get: () => '' }, room), false);
});

test('room responses include safe details but never expose the password hash', () => {
  const response = roomResponse({
    room_code: 'ABCDE12345',
    name: 'Movie night',
    description: null,
    visibility: 'private',
    password_hash: 'stored-hash',
    host_token_hash: 'host-token-hash',
    max_participants: 4,
    playback_control: 'host',
    source_type: 'link',
    source_url: 'https://youtu.be/dQw4w9WgXcQ',
    host_name: 'Alex',
    is_locked: false,
  });

  assert.equal(response.roomCode, 'ABCDE12345');
  assert.equal(response.sourceUrl, 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(Object.hasOwn(response, 'password_hash'), false);
  assert.equal(Object.hasOwn(response, 'host_token_hash'), false);
  assert.equal(JSON.stringify(response).includes('stored-hash'), false);
  assert.equal(JSON.stringify(response).includes('host-token-hash'), false);
});
