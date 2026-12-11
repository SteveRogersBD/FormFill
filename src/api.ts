export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export function serviceOrigin(value: string | undefined): string {
  if (!value?.trim()) return '';
  const url = new URL(value.trim());
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('Use an HTTPS service origin or an HTTP loopback origin, without a path.');
  }
  return url.origin;
}

export const apiOrigin = serviceOrigin(import.meta.env.VITE_API_URL);

export async function requestJson<T>(origin: string, path: string, init: RequestInit = {}): Promise<T> {
  if (!origin) throw new Error('Set VITE_API_URL and rebuild ApplyAI to connect to its API.');
  const response = await fetch(origin + path, {
    ...init,
    cache: 'no-store',
    signal: init.signal ?? AbortSignal.timeout(130_000),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null;
    throw new ApiError(payload?.error || `Request failed (${response.status}).`, response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function jsonRequest(method: string, body?: unknown): RequestInit {
  return { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) };
}
