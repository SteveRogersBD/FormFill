import { authenticate, logout as endSession, watchUser, type User } from './auth';
import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Dashboard } from './Dashboard';
import { AuthScreen } from './AuthScreen';
import { SidePanel } from './SidePanel';
import { apiOrigin } from './api';
import { clearWorkspace } from './applicationWorkspace';
import { clearApplicationHistorySession } from './applicationHistory';
import './styles.css';

const ResumeEditor = lazy(() => import('./ResumeEditor').then((module) => ({ default: module.ResumeEditor })));

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const sidePanel = location.pathname.endsWith('sidepanel.html');

  useEffect(() => watchUser((currentUser) => {
    setUser(currentUser);
    setAuthReady(true);
  }), []);

  const logout = async () => {
    if (!user) return;
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.session) {
        const { clearResumeSessions } = await import('./resumeWorkspace');
        await Promise.all([clearWorkspace(user.uid), clearResumeSessions(user.uid), clearApplicationHistorySession(user.uid)]);
      }
    } finally {
      await endSession(user.uid);
    }
  };

  if (!authReady) return <main className="loading-screen">Loading ApplyAI…</main>;
  if (!apiOrigin) return <AuthScreen onLogin={authenticate} sidePanel={sidePanel} setupRequired />;
  if (!user) return <AuthScreen onLogin={authenticate} sidePanel={sidePanel} />;
  if (location.pathname.endsWith('resume-editor.html')) return <Suspense fallback={<main className="loading-screen">Loading resume studio…</main>}><ResumeEditor key={user.uid} uid={user.uid} /></Suspense>;
  return sidePanel ? <SidePanel key={user.uid} user={user} onLogout={logout} /> : <Dashboard user={user} onLogout={logout} />;
}

createRoot(document.getElementById('root')!).render(<App />);
