import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { apiRequest } from '../api.js';

export function AuthForm({ mode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);

    const body = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      await apiRequest(`/${mode}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const returnTo = new URLSearchParams(location.search).get('next');
      const safeReturnTo = returnTo?.startsWith('/') && !returnTo.startsWith('//')
        ? returnTo
        : '/dashboard';
      navigate(safeReturnTo, { replace: true });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to sign in.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
      {mode === 'register' && (
        <label className="block space-y-2 text-sm font-medium">
          Username
          <input
            autoComplete="username"
            className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 outline-none transition focus:border-violet-400"
            maxLength="32"
            minLength="3"
            name="username"
            pattern="[A-Za-z0-9_]+"
            required
            title="Use 3–32 letters, numbers, or underscores."
          />
        </label>
      )}
      <label className="block space-y-2 text-sm font-medium">
        Email
        <input
          autoComplete="email"
          className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 outline-none transition focus:border-violet-400"
          name="email"
          required
          type="email"
        />
      </label>
      <label className="block space-y-2 text-sm font-medium">
        Password
        <input
          autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
          className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 outline-none transition focus:border-violet-400"
          maxLength="72"
          minLength={mode === 'register' ? '8' : '1'}
          name="password"
          required
          type="password"
        />
      </label>
      {error && (
        <p aria-live="polite" className="rounded-lg bg-red-950/60 px-4 py-3 text-sm text-red-200">
          {error}
        </p>
      )}
      <button
        className="w-full rounded-xl bg-violet-400 px-5 py-3 font-semibold text-zinc-950 transition hover:bg-violet-300 disabled:cursor-not-allowed disabled:opacity-60"
        disabled={isSubmitting}
        type="submit"
      >
        {isSubmitting ? 'Please wait…' : mode === 'register' ? 'Create account' : 'Sign in'}
      </button>
    </form>
  );
}
