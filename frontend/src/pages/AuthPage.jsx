import { Link, useLocation } from 'react-router-dom';
import { AuthForm } from '../components/AuthForm.jsx';

export function AuthPage({ mode }) {
  const location = useLocation();
  const authPath = isRegister => `/` + (isRegister ? 'register' : 'login') + location.search;
  const isRegister = mode === 'register';
  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-12">
      <section className="w-full max-w-md rounded-3xl border border-white/10 bg-zinc-950/70 p-8 shadow-2xl shadow-violet-950/20 sm:p-10">
        <Link className="text-sm font-semibold text-violet-300" to="/">
          ← Watch Party
        </Link>
        <h1 className="mt-8 text-3xl font-semibold">
          {isRegister ? 'Create your account' : 'Welcome back'}
        </h1>
        <p className="mt-2 text-sm text-zinc-400">
          {isRegister ? 'A few details and you’re in.' : 'Sign in to your account.'}
        </p>
        <AuthForm mode={mode} />
        <p className="mt-7 text-center text-sm text-zinc-400">
          {isRegister ? 'Already have an account? ' : 'New here? '}
          <Link
            className="font-semibold text-violet-300 hover:text-violet-200"
            to={authPath(!isRegister)}
          >
            {isRegister ? 'Sign in' : 'Create an account'}
          </Link>
        </p>
      </section>
    </main>
  );
}
