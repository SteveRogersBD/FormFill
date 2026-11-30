import { GoogleAuthProvider, onAuthStateChanged, signInWithCredential, signOut, type User } from 'firebase/auth/web-extension';
import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Dashboard } from './Dashboard';
import { AuthScreen } from './AuthScreen';
import { SidePanel } from './SidePanel';
import { firebaseReady, getFirebaseServices } from './firebase';
import { clearWorkspace } from './applicationWorkspace';
import './styles.css';

const ResumeEditor = lazy(() => import('./ResumeEditor').then((module) => ({ default: module.ResumeEditor })));

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const sidePanel = location.pathname.endsWith('sidepanel.html');

  useEffect(() => {
    if (!firebaseReady) {
      setAuthReady(true);
      return;
    }
    let unsubscribe: (() => void) | undefined;
    getFirebaseServices().then(({ auth }) => {
      unsubscribe = onAuthStateChanged(auth, (currentUser) => {
        setUser(currentUser);
        setAuthReady(true);
      });
    }).catch(() => setAuthReady(true));
    return () => unsubscribe?.();
  }, []);

  const login = async () => {
    if (import.meta.env.DEV && (typeof chrome === 'undefined' || !chrome.runtime?.id)) {
      const { auth } = await getFirebaseServices();
      const { GoogleAuthProvider: WebGoogleProvider, signInWithPopup } = await import('firebase/auth');
      await signInWithPopup(auth, new WebGoogleProvider());
      return;
    }
    const credential = await chrome.runtime.sendMessage({ type: 'APPLYAI_SIGN_IN' }) as { idToken?: string; accessToken?: string; error?: string };
    if (credential.error) throw new Error(credential.error);
    if (!credential.idToken || !credential.accessToken) throw new Error('Google sign-in did not return an authentication token.');
    const { auth } = await getFirebaseServices();
    await signInWithCredential(auth, GoogleAuthProvider.credential(credential.idToken, credential.accessToken));
  };
  const logout = async () => {
    if (user && typeof chrome !== 'undefined' && chrome.storage?.session) {
      await clearWorkspace(user.uid);
      const { clearResumeSessions } = await import('./resumeWorkspace');
      await clearResumeSessions(user.uid);
    }
    const { auth } = await getFirebaseServices();
    await signOut(auth);
  };

  if (!authReady) return <main className="loading-screen">Loading ApplyAI…</main>;
  if (!firebaseReady) return <AuthScreen onLogin={login} sidePanel={sidePanel} setupRequired />;
  if (!user) return <AuthScreen onLogin={login} sidePanel={sidePanel} />;
  if (location.pathname.endsWith('resume-editor.html')) return <Suspense fallback={<main className="loading-screen">Loading resume studio…</main>}><ResumeEditor key={user.uid} uid={user.uid} /></Suspense>;
  return sidePanel ? <SidePanel key={user.uid} user={user} onLogout={logout} /> : <Dashboard user={user} onLogout={logout} />;
}

createRoot(document.getElementById('root')!).render(<App />);
