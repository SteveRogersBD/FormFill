import express from 'express';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { resumeProfileSchema, emptyProfile } from '../src/profile.ts';
import { documentFromProfile } from '../src/resumeDocument.ts';
import { readDocx, templateDocx, reviseDocx } from './docx.mjs';
import { compileLatex } from './latex-client.mjs';
import {
  authUser,
  getObject,
  insert,
  listObjects,
  putObject,
  remove,
  removeObjects,
  rpc,
  select,
  update,
} from './supabase.mjs';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const VERSION_FIELDS = 'id,name,pdf_file_id,docx_file_id,job,created_at,updated_at';

function required(name) {
  const value = (process.env[name] ?? '').trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

const origin = new URL(required('PUBLIC_ORIGIN')).origin;
// ONLYOFFICE and this service share the public origin behind the reverse
// proxy. A local or split deployment can point each one at a private address.
const editorUrl = new URL((process.env.ONLYOFFICE_URL ?? '').trim() || origin).origin;
const selfUrl = new URL((process.env.SELF_URL ?? '').trim() || origin).origin;
const secret = required('JWT_SECRET');
if (secret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.');

const accessSecret = createHmac('sha256', secret).update('applyai-document-access-v1').digest();
const app = express();
const MAX = 10 * 1024 * 1024;
const log = (event, data = {}) => console.info(JSON.stringify({ time: new Date().toISOString(), event, ...data }));
const error = (status, message) => Object.assign(new Error(message), { status });
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
const idSchema = z.string().uuid();
const versionSchema = z.string().uuid();
const kindSchema = z.enum(['resume', 'cover-letter']).default('resume');
const dbKind = (kind) => (kind === 'cover-letter' ? 'cover_letter' : 'resume');
const editsSchema = z.array(z.object({ id: z.string().max(100), before: z.string().max(20000), after: z.string().max(20000) }).strict()).max(300);

function sign(payload, key = secret) {
  const message = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
  return `${message}.${createHmac('sha256', key).update(message).digest('base64url')}`;
}

function verify(token, key = secret) {
  if (typeof token !== 'string' || token.length > 100000) throw error(401, 'Invalid document authorization.');
  const [header, payload, signature, extra] = token.split('.');
  if (!header || !payload || !signature || extra) throw error(401, 'Invalid document authorization.');
  const actual = Buffer.from(signature, 'base64url');
  const expected = createHmac('sha256', key).update(`${header}.${payload}`).digest();
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw error(401, 'Invalid document authorization.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  if (JSON.parse(Buffer.from(header, 'base64url')).alg !== 'HS256' || (claims.exp && claims.exp <= now()) || (claims.nbf && claims.nbf > now() + 5)) throw error(401, 'Document authorization expired. Reopen the editor.');
  return claims;
}

const capability = (payload) => sign({ ...payload, exp: now() + 8 * 3600 }, accessSecret);

function access(token, purpose) {
  const claims = verify(token, accessSecret);
  if (claims.purpose !== purpose || !claims.exp || !/^[A-Za-z0-9_-]{1,128}$/.test(claims.uid)) throw error(401, 'Invalid document authorization.');
  return claims;
}

function fromRow(row) {
  return {
    id: row.id,
    kind: row.kind === 'cover_letter' ? 'cover-letter' : 'resume',
    name: row.name,
    path: row.path,
    revision: row.revision,
    profile: row.profile ?? {},
    sourceVersionId: row.source_version_id ?? '',
    editorKey: row.editor_key ?? null,
    loadedRevision: row.loaded_revision ?? null,
    undo: row.undo ?? [],
    expiresAt: Date.parse(row.expires_at),
  };
}

async function session(uid, id) {
  const rows = await select('office_sessions', { user_id: `eq.${uid}`, id: `eq.${idSchema.parse(id)}`, select: '*', limit: 1 });
  if (!rows.length || Date.parse(rows[0].expires_at) < Date.now()) throw error(404, 'This document draft expired. Open a saved version or import it again.');
  return fromRow(rows[0]);
}

async function patchSession(uid, id, patch) {
  await update('office_sessions', { user_id: `eq.${uid}`, id: `eq.${id}` }, { ...patch, updated_at: new Date().toISOString() });
}

const locks = new Map();
async function locked(key, operation) {
  const previous = locks.get(key) ?? Promise.resolve();
  const task = previous.catch(() => {}).then(operation);
  locks.set(key, task);
  try {
    return await task;
  } finally {
    if (locks.get(key) === task) locks.delete(key);
  }
}

function safePath(uid, path) {
  if (typeof path !== 'string' || path.length > 300 || path.includes('..') || !path.startsWith(`${uid}/`)) {
    throw error(403, 'Document access denied.');
  }
  return path;
}

async function download(uid, path) {
  return getObject(safePath(uid, path));
}

async function store(uid, id, bytes) {
  await readDocx(bytes);
  const revision = digest(bytes);
  const path = `${uid}/drafts/${id}/${revision}.docx`;
  await putObject(path, bytes, DOCX);
  return { path, revision };
}

function profileFrom(value) {
  if (!value || typeof value !== 'object') return emptyProfile();
  const known = Object.fromEntries(Object.entries(value).filter(([key]) => key in resumeProfileSchema.shape));
  const parsed = resumeProfileSchema.safeParse(known);
  return parsed.success ? parsed.data : emptyProfile();
}

async function ownProfile(uid) {
  const rows = await select('profiles', { id: `eq.${uid}`, select: 'data', limit: 1 });
  return rows.length ? profileFrom(rows[0].data) : emptyProfile();
}

async function versionRow(uid, identifier) {
  const rows = await select('document_versions', { user_id: `eq.${uid}`, id: `eq.${versionSchema.parse(identifier)}`, select: '*', limit: 1 });
  return rows[0] ?? null;
}

// The cover letter library uses the same shape as the extension version record.
// Omit `document` because a saved letter has no stored editor document.
function libraryVersion(row) {
  const job = row.job && typeof row.job === 'object' && row.job.company && row.job.role && row.job.url ? row.job : null;
  return {
    id: row.id,
    name: row.name,
    pdfPath: row.pdf_file_id,
    ...(row.docx_file_id ? { docxPath: row.docx_file_id } : {}),
    createdAt: Date.parse(row.created_at),
    updatedAt: Date.parse(row.updated_at),
    ...(job ? { job } : {}),
  };
}

function sourceUrl(uid, path) {
  return `${selfUrl}/api/source/${capability({ uid, path: safePath(uid, path), purpose: 'source' })}`;
}

function allowedDownload(value) {
  const url = new URL(value);
  const trusted = new Set([origin, editorUrl, selfUrl]);
  if (!trusted.has(url.origin) || url.username || url.password || !/^\/(?:[\w.-]+\/)?cache\/files\//.test(url.pathname)) {
    throw error(400, 'Unexpected document export address.');
  }
  return url;
}

async function fetchBytes(value) {
  const response = await fetch(allowedDownload(value), { redirect: 'error', signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw error(502, 'The document service could not provide the export. Retry.');
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > MAX) {
      await response.body.cancel().catch(() => {});
      throw error(413, 'The exported file exceeds 10 MB.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function editorConfig(uid, id, name) {
  const record = await session(uid, id);
  const key = `${id}-${record.revision.slice(0, 24)}`;
  await patchSession(uid, id, { editor_key: key, loaded_revision: record.revision });
  const value = {
    documentType: 'word',
    type: 'desktop',
    width: '100%',
    height: '100%',
    document: {
      fileType: 'docx',
      key,
      title: `${name || record.name}.docx`,
      url: sourceUrl(uid, record.path),
      permissions: { edit: true, download: true, print: true, review: true },
    },
    editorConfig: {
      mode: 'edit',
      lang: 'en',
      callbackUrl: `${selfUrl}/api/callback/${capability({ purpose: 'callback', uid, id, key })}`,
      user: { id: uid, name: record.kind === 'cover-letter' ? 'Cover letter author' : 'Resume author' },
      customization: { autosave: true, forcesave: false, compactHeader: true, help: false, about: false },
      coEditing: { mode: 'fast', change: false },
    },
  };
  return {
    id,
    kind: record.kind,
    revision: record.revision,
    name: record.name,
    sourceVersionId: record.sourceVersionId,
    config: { ...value, token: sign({ ...value, exp: now() + 8 * 3600 }) },
  };
}

async function snapshot(uid, id, value) {
  const record = await session(uid, id);
  const bytes = await fetchBytes(value);
  const saved = await store(uid, id, bytes);
  await patchSession(uid, id, { ...saved, expires_at: new Date(Date.now() + 7 * 86400000).toISOString() });
  const { targets } = await readDocx(bytes);
  log('document_snapshot', { changed: record.revision !== saved.revision, bytes: bytes.length, paragraphs: targets.length });
  return { revision: saved.revision, targets };
}

async function pdf(uid, record) {
  const payload = { async: false, filetype: 'docx', outputtype: 'pdf', key: `${record.id}-${record.revision}-pdf`, url: sourceUrl(uid, record.path) };
  const response = await fetch(`${editorUrl}/converter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ ...payload, token: sign({ ...payload, operation: 'converter', exp: now() + 180 }) }),
    signal: AbortSignal.timeout(120000),
  });
  const result = await response.json();
  if (result.error || result.endConvert !== true) {
    throw error(502, `PDF conversion failed (code ${result.error ?? 'incomplete'}). Your DOCX draft is preserved.`);
  }
  const bytes = await fetchBytes(result.fileUrl);
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw error(502, 'The converter did not return a PDF.');
  return bytes;
}

function fileName(value, fallback) {
  const clean = value.replace(/\.(pdf|docx)$/i, '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100).replace(/^\.+/, '');
  return clean || fallback;
}

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  const requestOrigin = req.get('origin');
  const allowed = requestOrigin === origin || /^chrome-extension:\/\/[a-p]{32}$/.test(requestOrigin ?? '') || requestOrigin === 'http://localhost:5180';
  if (requestOrigin && allowed) {
    res.set('Access-Control-Allow-Origin', requestOrigin);
    res.vary('Origin');
    res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(allowed ? 204 : 403);
  next();
});
app.use(express.json({ limit: '15mb' }));

let readyUntil = 0;
let ready = false;
async function storeReady() {
  if (Date.now() < readyUntil) return ready;
  ready = await select('office_sessions', { select: 'id', limit: 1 }).then(() => true).catch(() => false);
  readyUntil = Date.now() + 30_000;
  return ready;
}

app.get('/api/health', async (_req, res) => {
  res.status(200).json({ ready: await storeReady(), service: 'applyai-documents' });
});
app.use('/studio', express.static(fileURLToPath(new URL('./public', import.meta.url)), {
  setHeaders: (res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'");
  },
}));

app.get('/api/source/:token', async (req, res) => {
  const claims = access(req.params.token, 'source');
  res.type(DOCX).send(await download(claims.uid, claims.path));
});

app.post('/api/callback/:token', async (req, res) => {
  const claims = access(req.params.token, 'callback');
  const authorization = req.body.token ?? req.get('authorization')?.replace(/^Bearer /i, '');
  const signed = verify(authorization);
  const body = signed.payload ?? signed;
  if (signed.operation !== 'callback' || body.key !== claims.key || body.status !== req.body.status || body.url !== req.body.url) {
    throw error(401, 'Invalid document callback.');
  }
  await locked(`${claims.uid}/${claims.id}`, async () => {
    const record = await session(claims.uid, claims.id);
    if (record.editorKey !== body.key) return;
    if (body.status === 2 && body.url) await snapshot(claims.uid, claims.id, body.url);
    else if ([3, 7].includes(body.status)) log('document_callback_failed', { status: body.status });
  });
  res.json({ error: 0 });
});

const rate = new Map();
app.use('/api', async (req, _res, next) => {
  try {
    const token = req.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) throw error(401, 'Sign in to ApplyAI to edit resumes.');
    const user = await authUser(token);
    req.uid = user.id;
    const usage = rate.get(user.id) ?? { until: Date.now() + 60000, count: 0 };
    if (usage.until < Date.now()) {
      usage.until = Date.now() + 60000;
      usage.count = 0;
    }
    usage.count++;
    rate.set(user.id, usage);
    if (usage.count > 120) throw error(429, 'Too many document requests. Wait a minute and retry.');
    next();
  } catch (reason) {
    next(reason.status ? reason : error(401, 'Your sign-in expired. Reopen ApplyAI.'));
  }
});

app.post('/api/latex/compile', async (req, res) => {
  const { source } = z.object({ source: z.string().min(1).max(100_000) }).strict().parse(req.body);
  const compiled = await compileLatex(source);
  log('latex_compiled', { bytes: compiled.length });
  res.type('application/pdf').send(compiled);
});

app.get('/api/cover-letters', async (req, res) => {
  const rows = await select('document_versions', {
    user_id: `eq.${req.uid}`,
    kind: 'eq.cover_letter',
    select: VERSION_FIELDS,
    order: 'created_at.desc',
    limit: 50,
  });
  res.json({ versions: rows.filter((row) => row.pdf_file_id).map(libraryVersion) });
});

app.get('/api/resumes/:id/text', async (req, res) => {
  const record = await versionRow(req.uid, req.params.id);
  if (!record || !record.docx_file_id) throw error(404, 'The selected resume has no saved DOCX source.');
  const { targets } = await readDocx(await download(req.uid, record.docx_file_id));
  res.json({ text: targets.map(({ text }) => text).join('\n') });
});

app.post('/api/sessions', async (req, res) => {
  const input = z.object({
    kind: kindSchema,
    name: z.string().trim().min(1).max(120),
    versionId: z.string().max(500).optional(),
    profile: resumeProfileSchema.optional(),
    document: z.unknown().optional(),
    data: z.string().max(14000000).optional(),
    saveTemplate: z.literal(true).optional(),
    useTemplate: z.literal(true).optional(),
  }).strict().parse(req.body);
  const uid = req.uid;
  if (input.saveTemplate && (input.kind !== 'cover-letter' || !input.data || input.versionId || input.document)) {
    throw error(400, 'Choose a DOCX file to use as your cover letter template.');
  }
  let version = null;
  if (input.versionId) {
    version = await versionRow(uid, input.versionId);
    if (!version) throw error(404, 'This document version no longer exists.');
  }
  const profile = input.profile ?? (await ownProfile(uid));
  let bytes;
  if (input.data) {
    bytes = Buffer.from(input.data, 'base64');
  } else if (version?.docx_file_id) {
    bytes = await download(uid, version.docx_file_id);
  } else if (input.kind === 'cover-letter' && input.useTemplate) {
    bytes = await download(uid, `${uid}/templates/cover-letter.docx`).catch((reason) => {
      if (Number(reason.status) !== 404) throw reason;
      return null;
    });
  }
  if (input.kind === 'cover-letter' && !bytes && !input.document) {
    throw error(400, 'Open a cover letter with a starter document or a DOCX template.');
  }
  if (!bytes) {
    const source = input.document ?? (version?.document && Object.keys(version.document).length ? version.document : null) ?? documentFromProfile(profile);
    bytes = await templateDocx(source, input.kind).catch(() => templateDocx(documentFromProfile(profile), input.kind));
  }
  const id = randomUUID();
  const saved = await store(uid, id, bytes);
  const stamp = new Date();
  await insert('office_sessions', {
    id,
    user_id: uid,
    kind: dbKind(input.kind),
    path: saved.path,
    revision: saved.revision,
    name: input.name,
    profile,
    source_version_id: input.versionId ?? null,
    undo: [],
    created_at: stamp.toISOString(),
    updated_at: stamp.toISOString(),
    expires_at: new Date(stamp.getTime() + 7 * 86400000).toISOString(),
  });
  if (input.saveTemplate) {
    await putObject(`${uid}/templates/cover-letter.docx`, bytes, DOCX);
    log('cover_letter_template_saved', { bytes: bytes.length });
  }
  log('document_session_created', { bytes: bytes.length, importedDocx: Boolean(input.data), fromVersion: Boolean(input.versionId) });
  res.json(await editorConfig(uid, id));
});

app.get('/api/sessions/:id', async (req, res) => {
  res.json(await locked(`${req.uid}/${req.params.id}`, () => editorConfig(req.uid, req.params.id)));
});

app.post('/api/sessions/:id/snapshot', async (req, res) => {
  const input = z.object({ url: z.string().max(10000), editorKey: z.string().max(150) }).strict().parse(req.body);
  res.json(await locked(`${req.uid}/${req.params.id}`, async () => {
    const record = await session(req.uid, req.params.id);
    if (record.editorKey !== input.editorKey) throw error(409, 'The editor session changed. Reopen this document.');
    return snapshot(req.uid, req.params.id, input.url);
  }));
});

app.post('/api/sessions/:id/revise', async (req, res) => {
  const input = z.object({ revision: z.string().length(64), edits: editsSchema }).strict().parse(req.body);
  res.json(await locked(`${req.uid}/${req.params.id}`, async () => {
    const record = await session(req.uid, req.params.id);
    if (record.revision !== input.revision) throw error(409, 'The resume changed. Generate a new AI proposal.');
    const bytes = await reviseDocx(await download(req.uid, record.path), input.edits);
    const saved = await store(req.uid, req.params.id, bytes);
    const appliedText = digest(Buffer.from(JSON.stringify((await readDocx(bytes)).targets)));
    await patchSession(req.uid, req.params.id, {
      ...saved,
      undo: [...record.undo, { path: record.path, revision: record.revision, appliedText }].slice(-10),
    });
    log('document_ai_revision_applied', { paragraphs: input.edits.length });
    return editorConfig(req.uid, req.params.id);
  }));
});

app.post('/api/sessions/:id/undo', async (req, res) => {
  res.json(await locked(`${req.uid}/${req.params.id}`, async () => {
    const record = await session(req.uid, req.params.id);
    const previous = record.undo.at(-1);
    if (!previous) throw error(409, 'There is no AI revision to undo.');
    const currentText = digest(Buffer.from(JSON.stringify((await readDocx(await download(req.uid, record.path))).targets)));
    if (currentText !== previous.appliedText) throw error(409, 'The document has manual changes after this AI revision. Undo those in the editor first.');
    await patchSession(req.uid, req.params.id, { path: previous.path, revision: previous.revision, undo: record.undo.slice(0, -1) });
    log('document_ai_revision_undone');
    return editorConfig(req.uid, req.params.id);
  }));
});

app.get('/api/sessions/:id/file/:format', async (req, res) => {
  const record = await session(req.uid, req.params.id);
  if (!['docx', 'pdf'].includes(req.params.format)) throw error(400, 'Choose DOCX or PDF.');
  const bytes = req.params.format === 'pdf' ? await pdf(req.uid, record) : await download(req.uid, record.path);
  res.type(req.params.format === 'pdf' ? 'application/pdf' : DOCX).send(bytes);
});

app.post('/api/sessions/:id/save', async (req, res) => {
  const input = z.object({
    name: z.string().trim().min(1).max(120),
    replaceId: z.string().max(500).optional(),
    expectedUpdatedAt: z.number().optional(),
    job: z.object({ company: z.string().max(300), role: z.string().max(500), url: z.string().url().max(3000) }).optional(),
  }).strict().parse(req.body);
  res.json(await locked(`${req.uid}/${req.params.id}`, async () => {
    const record = await session(req.uid, req.params.id);
    const uid = req.uid;
    const kind = dbKind(record.kind);
    const bytes = await download(uid, record.path);
    const exported = await pdf(uid, record);
    const fileId = randomUUID().replace(/-/g, '');
    const filename = fileName(input.name, record.kind === 'cover-letter' ? 'Cover-letter' : 'Resume');
    const docxPath = `${uid}/${fileId}_${filename}.docx`;
    const pdfPath = `${uid}/${fileId}_${filename}.pdf`;
    try {
      await putObject(docxPath, bytes, DOCX);
      await putObject(pdfPath, exported, 'application/pdf');
      let versionId;
      if (input.replaceId) {
        const existing = await versionRow(uid, input.replaceId);
        if (!existing) throw error(404, 'This document version no longer exists.');
        if (existing.kind !== kind) throw error(400, 'Choose a version of the same document kind.');
        if (input.expectedUpdatedAt && Date.parse(existing.updated_at) !== input.expectedUpdatedAt) {
          throw error(409, 'This version changed in another editor. Save as a new version or reopen it.');
        }
        versionId = existing.id;
        await update('document_versions', { user_id: `eq.${uid}`, id: `eq.${existing.id}` }, {
          name: input.name,
          docx_file_id: docxPath,
          pdf_file_id: pdfPath,
          updated_at: new Date().toISOString(),
          ...(input.job ? { job: input.job } : {}),
        });
      } else {
        const saved = await insert('document_versions', {
          user_id: uid,
          kind,
          name: input.name,
          revision: 1,
          document: {},
          docx_file_id: docxPath,
          pdf_file_id: pdfPath,
          job: input.job ?? {},
        });
        versionId = saved[0].id;
      }
      const defaults = await select('document_versions', { user_id: `eq.${uid}`, kind: `eq.${kind}`, is_default: 'eq.true', select: 'id', limit: 1 });
      if (!defaults.length) {
        await rpc('set_default_document_version', { owner_id: uid, version_id: versionId });
      }
      log('document_version_saved', { kind, replaced: Boolean(input.replaceId), docxBytes: bytes.length, pdfBytes: exported.length });
      return { id: versionId };
    } catch (reason) {
      await removeObjects([docxPath, pdfPath]).catch(() => {});
      throw reason;
    }
  }));
});

app.use((reason, req, res, _next) => {
  const status = reason instanceof z.ZodError ? 400 : (reason.status ?? 500);
  log('document_request_failed', { status, kind: reason instanceof z.ZodError ? 'validation' : String(reason.code ?? reason.name ?? 'unknown') });
  if (!res.headersSent) {
    res.status(status).json({
      error: reason instanceof z.ZodError
        ? 'Invalid document request. Check the selected file and fields.'
        : reason.status
          ? reason.message
          : 'The document service could not complete this request. Your draft is preserved; retry.',
    });
  }
});

async function purgeExpired() {
  const cutoff = new Date().toISOString();
  const expired = await select('office_sessions', { expires_at: `lt.${cutoff}`, select: 'id,user_id', limit: 100 });
  for (const row of expired) {
    const prefix = `${row.user_id}/drafts/${row.id}`;
    const objects = await listObjects(prefix).catch(() => []);
    const paths = objects.filter((object) => object?.id && object.name).map((object) => `${prefix}/${object.name}`);
    if (paths.length) await removeObjects(paths).catch(() => {});
    await remove('office_sessions', { id: `eq.${row.id}` }).catch(() => {});
  }
  if (expired.length) log('document_drafts_expired', { removed: expired.length });
}

setInterval(() => {
  for (const [uid, usage] of rate) if (usage.until < Date.now()) rate.delete(uid);
}, 60000).unref();
setInterval(() => purgeExpired().catch((reason) => log('document_cleanup_failed', { message: reason.message })), 3600000).unref();
app.listen(Number(process.env.PORT || 8080), '0.0.0.0', () => {
  log('document_service_started');
  purgeExpired().catch((reason) => log('document_cleanup_failed', { message: reason.message }));
});
