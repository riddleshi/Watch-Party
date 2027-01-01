const RECENT_ROOM_KEY = 'watch-party.recent-room';
const ROOM_CODE_PATTERN = /^[A-Z0-9]{5,10}$/;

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
