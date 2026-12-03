import { useState } from 'react';
import { api } from '../api.js';
import Scene from '../components/Scene.jsx';
import { Wordmark } from '../components/Shell.jsx';
import { ArrowIcon, Button, Field, inputClass } from '../components/ui.jsx';

const PROMISES = [
  ['Missed a block?', 'It reschedules itself before your deadline.'],
  ['Hard work, best hours.', 'It learns when you actually focus and puts demanding tasks there.'],
  ['Drifting to your phone?', 'An optional camera coach calls you back. Video never leaves your device.'],
];

export default function AuthPage({ onSignedIn }) {
  const [mode, setMode] = useState('login');
  const [values, setValues] = useState({ display_name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const change = event => setValues(v => ({ ...v, [event.target.name]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kuala_Lumpur';
      const body = mode === 'login' ? { email: values.email, password: values.password } : { ...values, timezone };
      onSignedIn(await api(mode === 'login' ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body }));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  const switchMode = () => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); };

  return (
    <div className="relative min-h-screen text-white">
      <Scene />
      <header className="masthead safe-top fixed inset-x-3 top-3 z-30 mx-auto flex max-w-[1400px] items-center justify-between rounded-[14px] px-4 py-3 sm:inset-x-5 sm:top-4 sm:px-6 lg:inset-x-8">
        <Wordmark />
        <span className="hidden items-center gap-2 text-xs text-white/70 sm:flex"><span className="live-dot" />Private study space</span>
      </header>

      {/* Phones: headline, then the form (so signing in needs no scrolling), then the details.
          Wide screens: headline and details on the left, the form on the right. */}
      <main className="mx-auto grid min-h-screen max-w-[1400px] items-center gap-10 px-5 pt-28 pb-16 sm:gap-12 sm:px-8 sm:pt-32 lg:grid-cols-[1.15fr_.85fr] lg:content-center lg:gap-x-20 lg:gap-y-0 lg:pt-28">
        <section className="stagger max-w-2xl lg:col-start-1 lg:row-start-1">
          <p className="page-index">Your ambition, in motion</p>
          <h1 className="display mt-7 text-[3.2rem] font-bold sm:text-[5.2rem]">Make time.<br /><em className="font-normal text-sky-100">Make it matter.</em></h1>
          <p className="mt-7 max-w-md text-[15px] leading-7 text-white/75">A study plan that moves with your life. It reschedules what slips, learns when you think best, and helps you start.</p>
        </section>

        <section className="dialog-in w-full max-w-md justify-self-center rounded-[16px] border border-white/60 bg-paper p-6 text-ink shadow-[0_40px_90px_-30px_rgba(0,0,0,.7)] min-[360px]:p-7 sm:p-9 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:justify-self-end">
          <p className="text-[10px] font-bold tracking-[.2em] text-sky-600 uppercase">{mode === 'login' ? 'Sign in' : 'New here'}</p>
          <h2 className="mt-2 text-[28px] font-normal tracking-[-.025em]">{mode === 'login' ? 'Welcome back' : 'Create your study space'}</h2>
          <p className="mt-2 text-sm leading-6 text-muted">{mode === 'login' ? 'Pick up where you left off.' : 'Your tasks and focus data stay private to your account.'}</p>
          <form onSubmit={submit} className="mt-7 space-y-4">
            {mode === 'register' && <Field label="Your name"><input className={inputClass} name="display_name" value={values.display_name} onChange={change} required maxLength={80} autoComplete="name" /></Field>}
            <Field label="Email"><input className={inputClass} name="email" type="email" value={values.email} onChange={change} required autoComplete="email" /></Field>
            <Field label="Password" hint={mode === 'register' ? 'At least 8 characters.' : undefined}>
              <input className={inputClass} name="password" type="password" value={values.password} onChange={change} required minLength={mode === 'register' ? 8 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
            </Field>
            {error && <p role="alert" className="rounded-lg border border-[#f3cfc6] bg-[#fbe9e4] p-3 text-xs leading-6 text-[#a3382a]">{error}</p>}
            <Button type="submit" disabled={busy} className="w-full" size="lg">{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</Button>
          </form>
          <p className="mt-6 border-t border-line pt-5 text-center text-sm text-muted">
            {mode === 'login' ? 'New to CogniSched? ' : 'Already have an account? '}
            <button type="button" className="btn-arrow inline-flex items-center gap-1 font-semibold text-sky-600" onClick={switchMode}>
              {mode === 'login' ? 'Create an account' : 'Sign in'}<ArrowIcon className="size-3.5" />
            </button>
          </p>
        </section>

        <section className="stagger max-w-2xl lg:col-start-1 lg:row-start-2 lg:mt-9">
          <ul className="grid gap-5 sm:grid-cols-3">
            {PROMISES.map(([title, text]) => (
              <li key={title} className="border-t border-white/20 pt-4 text-[13px] leading-6"><strong className="block font-semibold text-white">{title}</strong><span className="text-white/65">{text}</span></li>
            ))}
          </ul>
          <p className="mt-10 text-[10px] tracking-[.3em] text-white/45">FINAL YEAR PROJECT · MANAGEMENT AND SCIENCE UNIVERSITY</p>
        </section>
      </main>
    </div>
  );
}
