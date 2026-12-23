import { ApiError, apiOrigin, jsonRequest, requestJson } from './api';
import { getSelectedAiModel } from './aiModelSelection';

export interface User { uid: string; email: string | null; }

interface LoginResponse {
  user: { id: string; email: string | null };
  session: { access_token: string; refresh_token: string; expires_in: number };
}

interface Session {
  user: User;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

const sessionKey = 'applyai.session';

function readSession(): Session | null {
  try { return JSON.parse(localStorage.getItem(sessionKey) ?? 'null') as Session | null; }
  catch { return null; }
}

function writeSession(session: Session | null): void {
  if (session) localStorage.setItem(sessionKey, JSON.stringify(session));
  else localStorage.removeItem(sessionKey);
  window.dispatchEvent(new Event(sessionKey));
}

function saveSession(response: LoginResponse): Session {
  const session = {
    user: { uid: response.user.id, email: response.user.email },
    accessToken: response.session.access_token,
    refreshToken: response.session.refresh_token,
    expiresAt: Date.now() + response.session.expires_in * 1000,
  };
  writeSession(session);
  return session;
}

export function watchUser(listener: (user: User | null) => void): () => void {
  let last: User | null | undefined;
  const notify = () => {
    const user = readSession()?.user ?? null;
    if (last !== undefined && last?.uid === user?.uid && last?.email === user?.email) return;
    last = user;
    listener(user);
  };
  const onStorage = (event: StorageEvent) => { if (event.key === sessionKey || event.key === null) notify(); };
  window.addEventListener(sessionKey, notify);
  window.addEventListener('storage', onStorage);
  notify();
  return () => {
    window.removeEventListener(sessionKey, notify);
    window.removeEventListener('storage', onStorage);
  };
}

export function authenticate(mode: 'login' | 'signup', email: string, password: string): Promise<boolean> {
  return navigator.locks.request(sessionKey, async () => {
    const result = await requestJson<LoginResponse | { session: null }>(apiOrigin, `/api/auth/${mode}`, jsonRequest('POST', { email, password }));
    if (!result.session) return false;
    saveSession(result);
    return true;
  });
}

// Supabase rotates refresh tokens. The lock covers every extension page using this session.
function currentSession(uid?: string, rejectedToken?: string): Promise<Session> {
  return navigator.locks.request(sessionKey, async () => {
    const session = readSession();
    if (!session || (uid && uid !== session.user.uid)) throw new ApiError('Sign in to ApplyAI to continue.', 401);
    if (session.expiresAt - Date.now() > 30_000 && session.accessToken !== rejectedToken) return session;
    try {
      return saveSession(await requestJson<LoginResponse>(apiOrigin, '/api/auth/refresh', jsonRequest('POST', { refresh_token: session.refreshToken })));
    } catch (reason) {
      if (reason instanceof ApiError && [400, 401, 403].includes(reason.status)) writeSession(null);
      throw reason;
    }
  });
}

export async function withAccessToken<T>(operation: (token: string) => Promise<T>, uid?: string): Promise<T> {
  const session = await currentSession(uid);
  try { return await operation(session.accessToken); }
  catch (reason) {
    if (!(reason instanceof ApiError) || reason.status !== 401) throw reason;
    const refreshed = await currentSession(session.user.uid, session.accessToken);
    return operation(refreshed.accessToken);
  }
}

export async function apiRequest<T>(path: string, method = 'GET', body?: unknown, uid?: string): Promise<T> {
  const selectedModel = await getSelectedAiModel();
  const init = jsonRequest(method, body);
  return withAccessToken((token) => requestJson<T>(apiOrigin, `/api/${path}`, {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${token}`,
      ...(selectedModel ? { 'X-ApplyAI-Model': selectedModel } : {}),
    },
  }), uid);
}

export function logout(uid: string): Promise<void> {
  return navigator.locks.request(sessionKey, async () => {
    const session = readSession();
    if (session?.user.uid !== uid) return;
    writeSession(null);
    let token = session.accessToken;
    if (session.expiresAt <= Date.now()) {
      try {
        const refreshed = await requestJson<LoginResponse>(apiOrigin, '/api/auth/refresh', jsonRequest('POST', { refresh_token: session.refreshToken }));
        token = refreshed.session.access_token;
      } catch { return; }
    }
    await requestJson<void>(apiOrigin, '/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
  });
}
