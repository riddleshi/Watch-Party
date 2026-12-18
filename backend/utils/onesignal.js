const ONESIGNAL_API_BASE = 'https://api.onesignal.com';

async function sendFriendInviteNotification({ recipientId, senderName, roomCode, inviteToken }) {
  const appId = process.env.ONESIGNAL_APP_ID?.trim();
  const apiKey = process.env.ONESIGNAL_REST_API_KEY?.trim();
  if (!appId || !apiKey) {
    const error = new Error('Push notifications are not configured on the server.');
    error.status = 503;
    throw error;
  }

  const origin = process.env.WEB_ORIGIN || 'http://localhost:5173';
  const roomUrl = new URL('/joinRoom', origin);
  roomUrl.searchParams.set('roomCode', roomCode);
  roomUrl.searchParams.set('invite', inviteToken);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  let response;
  try {
    response = await fetch(`${ONESIGNAL_API_BASE}/notifications?c=push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Key ${apiKey}`,
      },
      body: JSON.stringify({
        app_id: appId,
        include_aliases: { external_id: [String(recipientId)] },
        target_channel: 'push',
        headings: { en: 'Watch Party invitation' },
        contents: {
          en: `${senderName} invited you to a Watch Party.`,
        },
        url: roomUrl.toString(),
        data: { roomCode, type: 'room_invite' },
      }),
      signal: controller.signal,
    });
  } catch (cause) {
    const error = new Error(
      cause?.name === 'AbortError'
        ? 'OneSignal took too long to respond. Please try again.'
        : 'OneSignal could not be reached. Please try again.',
    );
    error.status = cause?.name === 'AbortError' ? 504 : 502;
    throw error;
  } finally {
    clearTimeout(timeout);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    const error = new Error('OneSignal returned an invalid response.');
    error.status = 502;
    throw error;
  }
  if (!response.ok) {
    const error = new Error('OneSignal could not send this push invite.');
    error.status = 502;
    throw error;
  }
  return {
    notificationId: typeof payload.id === 'string' ? payload.id : null,
    recipients: Number.isSafeInteger(payload.recipients) ? payload.recipients : null,
  };
}

module.exports = { sendFriendInviteNotification };
