import { useState, type FormEvent } from 'react';

export function AuthScreen({ onLogin, sidePanel, setupRequired = false }: {
  onLogin: (mode: 'login' | 'signup', email: string, password: string) => Promise<boolean>;
  sidePanel: boolean;
  setupRequired?: boolean;
}) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [working, setWorking] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setWorking(true);
    setError('');
    setNotice('');
    try {
      if (!await onLogin(mode, String(fields.get('email')), String(fields.get('password')))) {
        setNotice('Check your email to confirm your account, then sign in.');
        setMode('login');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not sign in.');
    } finally { setWorking(false); }
  };

  return <main className={`auth-shell ${sidePanel ? 'auth-compact' : ''}`}>
    <div className="brand-mark">A</div>
    <p className="eyebrow">YOUR APPLICATION COPILOT</p>
    <h1>{setupRequired ? 'Connect the ApplyAI API' : 'Make every application easier.'}</h1>
    {setupRequired ? <p className="muted">Set VITE_API_URL in .env.local and rebuild the extension.</p> : <form onSubmit={submit}>
      <label className="form-field"><span>Email</span><input name="email" type="email" autoComplete="email" required disabled={working} /></label>
      <label className="form-field"><span>Password</span><input key={mode} name="password" type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} required disabled={working} /></label>
      {error && <div className="notice error" role="alert">{error}</div>}
      {notice && <p className="field-note" role="status">{notice}</p>}
      <button className="button primary wide" disabled={working}>{working ? 'Working…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
      <button type="button" className="button quiet wide" disabled={working} onClick={() => { setError(''); setNotice(''); setMode(mode === 'login' ? 'signup' : 'login'); }}>{mode === 'login' ? 'Create an account' : 'Back to sign in'}</button>
    </form>}
  </main>;
}
