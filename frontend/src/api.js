export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8080';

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
  const payload = await response.json();

  if (!response.ok) {
    const error = new Error(payload.message || 'The request could not be completed.');
    error.status = response.status;
    throw error;
  }

  return payload;
}
