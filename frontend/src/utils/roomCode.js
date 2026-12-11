const ROOM_CODE_PATTERN = /^[A-Z0-9]{5,10}$/i;
const ROOM_PAGE_NAMES = new Set(['room', 'roomPreview']);

export function parseRoomCode(value) {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  if (ROOM_CODE_PATTERN.test(input)) return input.toUpperCase();
  if (!input) return null;

  let url;
  try {
    url = new URL(input, 'http://watch-party.local');
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol)) return null;

  const segments = url.pathname.split('/').filter(Boolean);
  if (
    segments.length !== 2 ||
    !ROOM_PAGE_NAMES.has(segments[0]) ||
    !ROOM_CODE_PATTERN.test(segments[1])
  ) {
    return null;
  }

  return segments[1].toUpperCase();
}
