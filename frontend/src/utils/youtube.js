const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

export function parseYouTubeVideo(input) {
  if (typeof input !== 'string' || !input.trim()) return null;

  let url;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) return null;

  const segments = url.pathname.split('/').filter(Boolean);
  let videoId = '';

  if (url.hostname.endsWith('youtu.be')) {
    videoId = segments[0] ?? '';
  } else if (segments[0] === 'watch') {
    videoId = url.searchParams.get('v') ?? '';
  } else if (['embed', 'shorts', 'live'].includes(segments[0])) {
    videoId = segments[1] ?? '';
  }

  if (!VIDEO_ID_PATTERN.test(videoId)) return null;

  return {
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    title: `YouTube video ${videoId}`,
  };
}
