import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRoomCode } from './roomCode.js';

test('parses room codes and valid invite links', () => {
  assert.equal(parseRoomCode('abcde12345'), 'ABCDE12345');
  assert.equal(
    parseRoomCode('https://watch-party.example/roomPreview/abcde12345'),
    'ABCDE12345',
  );
  assert.equal(parseRoomCode('/room/abcde12345'), 'ABCDE12345');
});

test('rejects links that do not identify a supported room route', () => {
  assert.equal(parseRoomCode('https://example.com/roomPreview/not-a-code'), null);
  assert.equal(parseRoomCode('https://example.com/other/ABCDE12345'), null);
  assert.equal(parseRoomCode('ftp://example.com/room/ABCDE12345'), null);
  assert.equal(parseRoomCode(''), null);
});
