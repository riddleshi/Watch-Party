import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiRequest } from '../api.js';

export function DashboardPage() {
  const navigate = useNavigate();
  const [user, setUser] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    apiRequest('/profile')
      .then((result) => {
        if (active && result.authenticated) setUser(result.user);
      })
      .catch(() => {
        if (active) navigate('/login', { replace: true });
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  async function signOut() {
    setError('');
    try {
      await apiRequest('/logout', { method: 'POST' });
      navigate('/login', { replace: true });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to sign out.');
    }
  }

  if (!user) {
    return (
      <main className="flex min-h-screen items-center justify-center px-6 text-zinc-400">
        Checking your session…
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col px-6 py-10">
      <header className="flex items-center justify-between border-b border-white/10 pb-6">
        <Link className="text-lg font-semibold text-violet-300" to="/">
          Watch Party
        </Link>
        <button
          className="rounded-lg border border-white/15 px-4 py-2 text-sm font-medium transition hover:bg-white/5"
          onClick={signOut}
          type="button"
        >
          Sign out
        </button>
      </header>
      <section className="flex flex-1 flex-col justify-center py-16">
        <p className="text-sm font-semibold uppercase tracking-[0.25em] text-violet-300">
          Account ready
        </p>
        <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">
          Welcome, {user.username}.
        </h1>
        <p className="mt-4 text-zinc-400">{user.email}</p>
        <p className="mt-10 max-w-xl leading-7 text-zinc-400">
          Authentication is connected. Friends, watch rooms, and saved videos are
          intentionally not part of this starter yet.
        </p>
        {error && <p aria-live="polite" className="mt-5 text-sm text-red-300">{error}</p>}
      </section>
    </main>
  );
}
