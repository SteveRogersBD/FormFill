// Minimal Supabase client for the document service.
// It uses the secret key, so it acts as the service role and stays on the
// server. User access is checked separately with that user's access token.

const projectUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
const secretKey = (process.env.SUPABASE_SECRET_KEY ?? '').trim();
if (!projectUrl || !secretKey) {
  throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY must be set.');
}
if (!/^https?:\/\/[^/?#]+$/.test(projectUrl)) {
  throw new Error('Use the Supabase project URL without a path, query or fragment.');
}

export const BUCKET = (process.env.STORAGE_BUCKET ?? '').trim() || 'resumes';

const serviceHeaders = { apikey: secretKey, Authorization: `Bearer ${secretKey}` };
const TIMEOUT = 30_000;
const MISSING = 'The document is missing or inaccessible.';

function failure(message, status) {
  return Object.assign(new Error(message), { status });
}

async function send(path, options = {}, notFound = 'The document store has no such record or table.') {
  let response;
  try {
    response = await fetch(`${projectUrl}${path}`, {
      ...options,
      headers: { ...serviceHeaders, ...(options.headers ?? {}) },
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch {
    throw failure('The document store did not answer. Retry in a moment.', 503);
  }
  if (response.ok) return response;
  const payload = await response.json().catch(() => ({}));
  const reported = Number(payload?.statusCode);
  const status = reported >= 400 && reported < 500 ? reported : response.status;
  if (status === 401 || status === 403) throw failure('The document service is not allowed to read this file.', 403);
  if (status === 404) throw failure(notFound, 404);
  if (status === 409) throw failure('This record changed. Reload it before you save.', 409);
  if (status === 413) throw failure('Document exceeds 10 MB.', 413);
  if (status === 429) throw failure('Too many document requests. Wait a minute and retry.', 429);
  if (status < 500) throw failure('The document store rejected this request.', status);
  throw failure('The document store could not complete this request. Retry.', 502);
}

function query(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

async function rows(response) {
  if (response.status === 204) return [];
  return response.json().catch(() => []);
}

export async function authUser(token) {
  let response;
  try {
    response = await fetch(`${projectUrl}/auth/v1/user`, {
      headers: { apikey: secretKey, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch {
    throw failure('The document service could not check your sign-in. Retry.', 503);
  }
  if (response.status === 401 || response.status === 403) {
    throw failure('Your sign-in expired. Reopen ApplyAI.', 401);
  }
  if (!response.ok) throw failure('The document service could not check your sign-in. Retry.', 502);
  const user = await response.json().catch(() => null);
  if (!user || typeof user.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(user.id)) {
    throw failure('Unsupported account identifier.', 403);
  }
  return user;
}

export function select(table, params = {}) {
  return send(`/rest/v1/${table}${query(params)}`, { headers: { Accept: 'application/json' } }).then(rows);
}

export function insert(table, row) {
  return send(`/rest/v1/${table}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify(row),
  }).then(rows);
}

export function update(table, filters, patch) {
  return send(`/rest/v1/${table}${query(filters)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify(patch),
  }).then(rows);
}

export function remove(table, filters) {
  return send(`/rest/v1/${table}${query(filters)}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=representation' },
  }).then(rows);
}

export async function rpc(name, args) {
  const response = await send(`/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(args),
  });
  if (response.status === 204) return null;
  return response.json().catch(() => null);
}

function encodePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

export async function putObject(path, bytes, contentType) {
  await send(`/storage/v1/object/${BUCKET}/${encodePath(path)}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType, 'x-upsert': 'true', 'cache-control': 'private, no-store' },
    body: bytes,
  }, MISSING);
}

export async function getObject(path) {
  const response = await send(`/storage/v1/object/${BUCKET}/${encodePath(path)}`, {}, MISSING);
  return Buffer.from(await response.arrayBuffer());
}

export async function listObjects(prefix) {
  const response = await send(`/storage/v1/object/list/${BUCKET}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefix, limit: 1000, offset: 0 }),
  });
  return rows(response);
}

export async function removeObjects(paths) {
  if (!paths.length) return;
  await send(`/storage/v1/object/${BUCKET}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefixes: paths }),
  });
}

