export const API_URL = import.meta.env?.VITE_API_URL || 'http://localhost:8080';

function unexpectedResponseMessage(response) {
  if (response.status === 404) {
    return 'The API endpoint was not found. Restart or redeploy the backend to load its latest routes.';
  }
  return `The API returned a non-JSON response (HTTP ${response.status}). Check that VITE_API_URL points to the backend.`;
}

export async function apiRequest(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      credentials: 'include',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new Error(
      'Cannot reach the account service. Start PostgreSQL, configure the project .env, then run npm run dev from the project root.',
    );
  }
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('json')) {
    throw new Error(unexpectedResponseMessage(response));
  }

  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error(unexpectedResponseMessage(response));
  }

  if (!response.ok) {
    const error = new Error(payload.message || 'The request could not be completed.');
    error.status = response.status;
    throw error;
  }

  return payload;
}
