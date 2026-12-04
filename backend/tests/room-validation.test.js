const test = require('node:test');
const assert = require('node:assert/strict');
const { isValidRoomInput } = require('../controllers/roomController');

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
