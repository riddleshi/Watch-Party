import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { AuthPage } from './pages/AuthPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';

function HomePage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-16">
      <section className="w-full max-w-3xl text-center">
        <p className="mb-5 text-sm font-semibold uppercase tracking-[0.3em] text-violet-300">
          Watch Party
        </p>
        <h1 className="text-5xl font-semibold tracking-tight sm:text-7xl">
          Good stories are
          <span className="block text-violet-300">better together.</span>
        </h1>
        <p className="mx-auto mt-6 max-w-xl text-lg leading-8 text-zinc-400">
          A place to watch with friends, wherever they are. Create an account or
          sign in to get started.
        </p>
        <div className="mt-10 flex flex-wrap justify-center gap-4">
          <Link
            className="rounded-xl bg-violet-400 px-6 py-3 font-semibold text-zinc-950 transition hover:bg-violet-300"
            to="/register"
          >
            Create account
          </Link>
          <Link
            className="rounded-xl border border-white/15 px-6 py-3 font-semibold text-white transition hover:bg-white/5"
            to="/login"
          >
            Sign in
          </Link>
        </div>
      </section>
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<HomePage />} path="/" />
      <Route element={<AuthPage mode="login" />} path="/login" />
      <Route element={<AuthPage mode="register" />} path="/register" />
      <Route element={<DashboardPage />} path="/dashboard" />
      <Route element={<Navigate replace to="/" />} path="*" />
    </Routes>
  );
}
