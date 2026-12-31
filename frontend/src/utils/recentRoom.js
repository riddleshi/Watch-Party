const RECENT_ROOM_KEY = 'watch-party.recent-room';
const ROOM_CODE_PATTERN = /^[A-Z0-9]{5,10}$/;

//this file contains utility functions for handling recent 
// room information in the frontend of the application.
// the functions work the following way:
// readRecentRoom(storage) reads the recent room information from 
// the provided storage object (e.g., localStorage).
// saveRecentRoom(storage, { roomCode, name, role }) saves the recent room 
// information to the provided storage object.
// it validates the room code and role before saving, throwing an error if 
// they are invalid.


export function readRecentRoom(storage) {
  const storedRoom = storage.getItem(RECENT_ROOM_KEY);
  if (!storedRoom) return null;

  try {
    const room = JSON.parse(storedRoom);
    if (
      !room ||
      typeof room.roomCode !== 'string' ||
      !ROOM_CODE_PATTERN.test(room.roomCode) ||
      !['host', 'viewer'].includes(room.role)
    ) {
      return null;
    }

    return {
      roomCode: room.roomCode,
      name: typeof room.name === 'string' ? room.name : '',
      role: room.role,
    };
  } catch {
    return null;
  }
}

export function saveRecentRoom(storage, { roomCode, name, role }) {
  const normalizedCode = typeof roomCode === 'string' ? roomCode.toUpperCase() : '';
  if (!ROOM_CODE_PATTERN.test(normalizedCode) || !['host', 'viewer'].includes(role)) {
    throw new Error('The room details are invalid.');
  }

  storage.setItem(RECENT_ROOM_KEY, JSON.stringify({
    roomCode: normalizedCode,
    name: typeof name === 'string' ? name.slice(0, 100) : '',
    role,
  }));
}
