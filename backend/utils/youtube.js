const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const TITLE_REQUEST_TIMEOUT_MS = 3000;

function parseYouTubeVideoId(input) {
  if (typeof input !== 'string' || !input) return null;

  try {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    const hostname = url.hostname.toLowerCase();
    const segments = url.pathname.split('/').filter(Boolean);
    let videoId = '';

    if (hostname === 'youtu.be' || hostname === 'www.youtu.be') {
      videoId = segments[0] ?? '';
    } else if (
      ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com',
        'www.youtube-nocookie.com'].includes(hostname)
    ) {
      if (segments[0] === 'watch') videoId = url.searchParams.get('v') ?? '';
      else if (['embed', 'shorts', 'live'].includes(segments[0])) videoId = segments[1] ?? '';
    }

    return VIDEO_ID_PATTERN.test(videoId) ? videoId : null;
  } catch {
    return null;
  }
}

async function fetchYouTubeVideoTitle(videoId) {
  if (typeof videoId !== 'string' || !VIDEO_ID_PATTERN.test(videoId)) return null;

  const videoUrl = new URL('https://www.youtube.com/watch');
  videoUrl.searchParams.set('v', videoId);
  const metadataUrl = new URL('https://www.youtube.com/oembed');
  metadataUrl.searchParams.set('url', videoUrl.toString());
  metadataUrl.searchParams.set('format', 'json');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TITLE_REQUEST_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(metadataUrl, { signal: controller.signal });
  } catch (error) {
    if (error instanceof TypeError || error?.name === 'AbortError') return null;
    throw error;
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) return null;

  let metadata;
  try {
    metadata = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }

  if (!metadata || typeof metadata !== 'object' || typeof metadata.title !== 'string') {
    return null;
  }
  return metadata.title.trim().slice(0, 160) || null;
}

module.exports = {
  VIDEO_ID_PATTERN,
  fetchYouTubeVideoTitle,
  parseYouTubeVideoId,
};
