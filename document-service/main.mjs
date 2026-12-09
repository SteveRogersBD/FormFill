import express from 'express';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { z } from 'zod';
import { resumeProfileSchema, emptyProfile } from '../src/profile.ts';
import { documentFromProfile } from '../src/resumeDocument.ts';
import { readDocx, templateDocx, reviseDocx } from './docx.mjs';
import { compileLatex } from './latex-client.mjs';

const origin = new URL(process.env.PUBLIC_ORIGIN).origin;
const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) throw new Error('Document signing secret is not configured.');
const accessSecret = createHmac('sha256', secret).update('applyai-document-access-v1').digest();
initializeApp({ credential: applicationDefault(), projectId: process.env.GOOGLE_CLOUD_PROJECT, storageBucket: process.env.STORAGE_BUCKET });
const db = getFirestore(); const bucket = getStorage().bucket(); const app = express();
const MAX = 10 * 1024 * 1024; const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const log = (event, data = {}) => console.info(JSON.stringify({ time: new Date().toISOString(), event, ...data }));
const error = (status, message) => Object.assign(new Error(message), { status });
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
const idSchema = z.string().uuid();
const kindSchema = z.enum(['resume', 'cover-letter']).default('resume');
const libraryPath = (uid, kind) => `users/${uid}/${kind === 'cover-letter' ? 'coverLetters' : 'resumes'}`;
const letterTemplatePath = (uid) => `cover-letters/${uid}/template.docx`;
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
const sessionRef = (uid, id) => db.doc(`users/${uid}/officeSessions/${idSchema.parse(id)}`);
async function session(uid, id) {
  const record = await sessionRef(uid, id).get();
  if (!record.exists || record.data().expiresAt < Date.now()) throw error(404, 'This document draft expired. Open a saved version or import it again.');
  return record.data();
}
const locks = new Map();
async function locked(key, operation) {
  const previous = locks.get(key) ?? Promise.resolve();
  const task = previous.catch(() => {}).then(operation); locks.set(key, task);
  try { return await task; } finally { if (locks.get(key) === task) locks.delete(key); }
}
function safePath(uid, path) {
  if (typeof path !== 'string' || !['documents', 'document-drafts', 'resumes', 'cover-letters'].some((folder) => path.startsWith(`${folder}/${uid}/`)) || path.includes('..')) throw error(403, 'Document access denied.');
  return path;
}
async function download(uid, path) {
  const file = bucket.file(safePath(uid, path)); const [meta] = await file.getMetadata();
  if (Number(meta.size) > MAX) throw error(413, 'Document exceeds 10 MB.');
  const [bytes] = await file.download(); return bytes;
}
async function store(uid, id, bytes) {
  await readDocx(bytes);
  const revision = digest(bytes); const path = `document-drafts/${uid}/${id}/${revision}.docx`;
  await bucket.file(path).save(bytes, { resumable: false, contentType: DOCX, metadata: { cacheControl: 'private, no-store' } });
  return { path, revision };
}
function sourceUrl(uid, path) { return `${origin}/api/source/${capability({ uid, path: safePath(uid, path), purpose: 'source' })}`; }
function allowedDownload(value) {
  const url = new URL(value);
  if (url.origin !== origin || url.username || url.password || !/^\/(?:[\w.-]+\/)?cache\/files\//.test(url.pathname)) throw error(400, 'Unexpected document export address.');
  return url;
}
async function fetchBytes(value) {
  const response = await fetch(allowedDownload(value), { redirect: 'error', signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw error(502, 'The document service could not provide the export. Retry.');
  const chunks = []; let length = 0;
  for await (const chunk of response.body) { length += chunk.length; if (length > MAX) { await response.body.cancel().catch(() => {}); throw error(413, 'The exported file exceeds 10 MB.'); } chunks.push(chunk); }
  return Buffer.concat(chunks);
}
async function config(uid, id, name) {
  const record = await session(uid, id); const key = `${id}-${record.revision.slice(0, 24)}`;
  await sessionRef(uid, id).update({ editorKey: key, loadedRevision: record.revision });
  const value = { documentType: 'word', type: 'desktop', width: '100%', height: '100%',
    document: { fileType: 'docx', key, title: `${name || record.name}.docx`, url: sourceUrl(uid, record.path), permissions: { edit: true, download: true, print: true, review: true } },
    editorConfig: { mode: 'edit', lang: 'en', callbackUrl: `${origin}/api/callback/${capability({ purpose: 'callback', uid, id, key })}`, user: { id: uid, name: record.kind === 'cover-letter' ? 'Cover letter author' : 'Resume author' }, customization: { autosave: true, forcesave: false, compactHeader: true, help: false, about: false }, coEditing: { mode: 'fast', change: false } },
  };
  return { id, kind: record.kind ?? 'resume', revision: record.revision, name: record.name, sourceVersionId: record.sourceVersionId ?? '', config: { ...value, token: sign({ ...value, exp: now() + 8 * 3600 }) } };
}
async function snapshot(uid, id, value) {
  const record = await session(uid, id);
  const bytes = await fetchBytes(value); const saved = await store(uid, id, bytes);
  await sessionRef(uid, id).update({ ...saved, updatedAt: Date.now(), expiresAt: Date.now() + 7 * 86400000, expireAt: new Date(Date.now() + 7 * 86400000) });
  const { targets } = await readDocx(bytes);
  log('document_snapshot', { changed: record.revision !== saved.revision, bytes: bytes.length, paragraphs: targets.length });
  return { revision: saved.revision, targets };
}
async function pdf(uid, record) {
  const payload = { async: false, filetype: 'docx', outputtype: 'pdf', key: `${record.id}-${record.revision}-pdf`, url: sourceUrl(uid, record.path) };
  const response = await fetch(`${origin}/converter`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ ...payload, token: sign({ ...payload, operation: 'converter', exp: now() + 180 }) }), signal: AbortSignal.timeout(120000) });
  const result = await response.json();
  if (result.error || result.endConvert !== true) throw error(502, `PDF conversion failed (code ${result.error ?? 'incomplete'}). Your DOCX draft is preserved.`);
  const bytes = await fetchBytes(result.fileUrl);
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw error(502, 'The converter did not return a PDF.');
  return bytes;
}

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff');
  const requestOrigin = req.get('origin');
  const allowed = requestOrigin === origin || /^chrome-extension:\/\/[a-p]{32}$/.test(requestOrigin ?? '') || requestOrigin === 'http://localhost:5180';
  if (requestOrigin && allowed) { res.set('Access-Control-Allow-Origin', requestOrigin); res.vary('Origin'); res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type'); res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); }
  if (req.method === 'OPTIONS') return res.sendStatus(allowed ? 204 : 403);
  next();
});
app.use(express.json({ limit: '15mb' }));
app.get('/api/health', (_req, res) => res.json({ ready: true, service: 'applyai-documents' }));
app.use('/studio', express.static(fileURLToPath(new URL('./public', import.meta.url)), { setHeaders: (res) => { res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'"); } }));
app.get('/api/source/:token', async (req, res) => {
  const claims = access(req.params.token, 'source');
  res.type(DOCX).send(await download(claims.uid, claims.path));
});
app.post('/api/callback/:token', async (req, res) => {
  const claims = access(req.params.token, 'callback');
  const authorization = req.body.token ?? req.get('authorization')?.replace(/^Bearer /i, '');
  const signed = verify(authorization); const body = signed.payload ?? signed;
  if (signed.operation !== 'callback' || body.key !== claims.key || body.status !== req.body.status || body.url !== req.body.url) throw error(401, 'Invalid document callback.');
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
    const user = await getAuth().verifyIdToken(token);
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(user.uid)) throw error(403, 'Unsupported account identifier.');
    req.uid = user.uid;
    const usage = rate.get(user.uid) ?? { until: Date.now() + 60000, count: 0 };
    if (usage.until < Date.now()) { usage.until = Date.now() + 60000; usage.count = 0; }
    usage.count++; rate.set(user.uid, usage);
    if (usage.count > 120) throw error(429, 'Too many document requests. Wait a minute and retry.');
    next();
  } catch (reason) { next(reason.status ? reason : error(401, 'Your sign-in expired. Reopen ApplyAI.')); }
});
app.post('/api/latex/compile', async (req, res) => {
  const { source } = z.object({ source: z.string().min(1).max(100_000) }).strict().parse(req.body);
  const pdf = await compileLatex(source);
  log('latex_compiled', { bytes: pdf.length });
  res.type('application/pdf').send(pdf);
});

app.get('/api/cover-letters', async (req, res) => {
  const records = await db.collection(libraryPath(req.uid, 'cover-letter')).orderBy('updatedAt', 'desc').get();
  res.json({ versions: records.docs.map((record) => ({ ...record.data(), id: record.id })) });
});

app.get('/api/resumes/:id/text', async (req, res) => {
  const id = z.string().min(1).max(500).regex(/^[^/]+$/).parse(req.params.id);
  const record = await db.collection(libraryPath(req.uid, 'resume')).doc(id).get();
  if (!record.exists || !record.data().docxPath) throw error(404, 'The selected resume has no saved DOCX source.');
  const { targets } = await readDocx(await download(req.uid, record.data().docxPath));
  res.json({ text: targets.map(({ text }) => text).join('\n') });
});

app.post('/api/sessions', async (req, res) => {
  const input = z.object({ kind: kindSchema, name: z.string().trim().min(1).max(120), versionId: z.string().max(500).optional(), profile: resumeProfileSchema.optional(), document: z.unknown().optional(), data: z.string().max(14000000).optional(), saveTemplate: z.literal(true).optional(), useTemplate: z.literal(true).optional() }).strict().parse(req.body);
  const uid = req.uid; let version;
  if (input.saveTemplate && (input.kind !== 'cover-letter' || !input.data || input.versionId || input.document)) {
    throw error(400, 'Choose a DOCX file to use as your cover letter template.');
  }
  if (input.versionId) {
    if (input.versionId.includes('/')) throw error(400, 'Invalid version.');
    const saved = await db.collection(libraryPath(uid, input.kind)).doc(input.versionId).get();
    if (!saved.exists) throw error(404, 'This document version no longer exists.');
    version = saved.data();
  }
  const profile = resumeProfileSchema.parse(input.profile ?? version?.profile ?? (await db.doc(`users/${uid}/profile/current`).get()).data() ?? emptyProfile());
  let bytes;
  if (input.data) bytes = Buffer.from(input.data, 'base64');
  else if (version?.docxPath) bytes = await download(uid, version.docxPath);
  else if (input.kind === 'cover-letter' && input.useTemplate) {
    bytes = await download(uid, letterTemplatePath(uid)).catch((reason) => {
      if (Number(reason.code) !== 404) throw reason;
      return null;
    });
  }
  if (input.kind === 'cover-letter' && !bytes && !input.document) throw error(400, 'Open a cover letter with a starter document or a DOCX template.');
  bytes ??= await templateDocx(input.document ?? version?.document ?? documentFromProfile(profile), input.kind);
  const id = randomUUID(); const saved = await store(uid, id, bytes);
  await sessionRef(uid, id).set({ id, kind: input.kind, ...saved, name: input.name, profile, sourceVersionId: input.versionId ?? '', createdAt: Date.now(), updatedAt: Date.now(), expiresAt: Date.now() + 7 * 86400000, expireAt: new Date(Date.now() + 7 * 86400000), undo: [] });
  if (input.saveTemplate) {
    await bucket.file(letterTemplatePath(uid)).save(bytes, { resumable: false, contentType: DOCX, metadata: { cacheControl: 'private, no-store' } });
    log('cover_letter_template_saved', { bytes: bytes.length });
  }
  log('document_session_created', { bytes: bytes.length, importedDocx: Boolean(input.data), fromVersion: Boolean(input.versionId) });
  res.json(await config(uid, id));
});
app.get('/api/sessions/:id', async (req, res) => res.json(await locked(`${req.uid}/${req.params.id}`, () => config(req.uid, req.params.id))));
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
    await sessionRef(req.uid, req.params.id).update({ ...saved, updatedAt: Date.now(), undo: [...record.undo, { path: record.path, revision: record.revision, appliedText }].slice(-10) });
    log('document_ai_revision_applied', { paragraphs: input.edits.length });
    return config(req.uid, req.params.id);
  }));
});
app.post('/api/sessions/:id/undo', async (req, res) => {
  res.json(await locked(`${req.uid}/${req.params.id}`, async () => {
    const record = await session(req.uid, req.params.id); const previous = record.undo.at(-1);
    if (!previous) throw error(409, 'There is no AI revision to undo.');
    const currentText = digest(Buffer.from(JSON.stringify((await readDocx(await download(req.uid, record.path))).targets)));
    if (currentText !== previous.appliedText) throw error(409, 'The document has manual changes after this AI revision. Undo those in the editor first.');
    await sessionRef(req.uid, req.params.id).update({ path: previous.path, revision: previous.revision, undo: record.undo.slice(0, -1), updatedAt: Date.now() });
    log('document_ai_revision_undone');
    return config(req.uid, req.params.id);
  }));
});
app.get('/api/sessions/:id/file/:format', async (req, res) => {
  const record = await session(req.uid, req.params.id);
  if (!['docx', 'pdf'].includes(req.params.format)) throw error(400, 'Choose DOCX or PDF.');
  const bytes = req.params.format === 'pdf' ? await pdf(req.uid, record) : await download(req.uid, record.path);
  res.type(req.params.format === 'pdf' ? 'application/pdf' : DOCX).send(bytes);
});
app.post('/api/sessions/:id/save', async (req, res) => {
  const input = z.object({ name: z.string().trim().min(1).max(120), replaceId: z.string().max(500).optional(), expectedUpdatedAt: z.number().optional(), job: z.object({ company: z.string().max(300), role: z.string().max(500), url: z.string().url().max(3000) }).optional() }).strict().parse(req.body);
  if (input.replaceId?.includes('/')) throw error(400, 'Invalid version identifier.');
  res.json(await locked(`${req.uid}/${req.params.id}`, async () => {
    const record = await session(req.uid, req.params.id); const uid = req.uid;
    const kind = record.kind ?? 'resume';
    const isLetter = kind === 'cover-letter';
    const bytes = await download(uid, record.path); const exported = await pdf(uid, record); const fileId = randomUUID();
    const docxPath = `${isLetter ? 'cover-letters' : 'documents'}/${uid}/${fileId}.docx`;
    const filename = input.name.replace(/\.(pdf|docx)$/i, '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100) || (isLetter ? 'Cover-letter' : 'Resume');
    const pdfPath = `${isLetter ? 'cover-letters' : 'resumes'}/${uid}/${fileId}-${filename}.pdf`;
    const versionId = input.replaceId ?? randomUUID(); const ref = db.collection(libraryPath(uid, kind)).doc(versionId);
    const settings = db.doc(`users/${uid}/resumeSettings/current`);
    try {
      const uploads = await Promise.allSettled([
        bucket.file(docxPath).save(bytes, { resumable: false, contentType: DOCX, metadata: { cacheControl: 'private, no-store' } }),
        // Preserve the existing extension's Firebase getDownloadURL upload path.
        // This token is private metadata and is never returned by this API or logged.
        bucket.file(pdfPath).save(exported, { resumable: false, contentType: 'application/pdf', metadata: { cacheControl: 'private, no-store', ...(isLetter ? {} : { metadata: { firebaseStorageDownloadTokens: randomUUID() } }) } }),
      ]);
      const failed = uploads.find((upload) => upload.status === 'rejected');
      if (failed) throw failed.reason;
      await db.runTransaction(async (tx) => {
        const [previous, defaults] = await Promise.all([tx.get(ref), isLetter ? null : tx.get(settings)]);
        if (input.replaceId && (!previous.exists || previous.data().updatedAt !== input.expectedUpdatedAt)) throw error(409, 'This version changed in another editor. Save as a new version or reopen it.');
        const time = Math.max(Date.now(), (previous.data()?.updatedAt ?? 0) + 1);
        tx.set(ref, {
          name: input.name,
          ...(isLetter ? {} : { profile: { ...record.profile, resumePath: pdfPath } }),
          pdfPath, docxPath, createdAt: previous.data()?.createdAt ?? time, updatedAt: time,
          ...(input.job ? { job: input.job } : {}),
        });
        if (defaults && !defaults.exists) tx.set(settings, { defaultId: versionId });
      });
    } catch (reason) { await Promise.allSettled([bucket.file(docxPath).delete({ ignoreNotFound: true }), bucket.file(pdfPath).delete({ ignoreNotFound: true })]); throw reason; }
    log('document_version_saved', { kind, replaced: Boolean(input.replaceId), docxBytes: bytes.length, pdfBytes: exported.length });
    return { id: versionId };
  }));
});
app.use((reason, req, res, _next) => {
  const status = reason instanceof z.ZodError ? 400 : reason.status ?? 500;
  log('document_request_failed', { status, kind: reason instanceof z.ZodError ? 'validation' : String(reason.code ?? reason.name ?? 'unknown') });
  if (!res.headersSent) res.status(status).json({ error: reason instanceof z.ZodError ? 'Invalid document request. Check the selected file and fields.' : reason.status ? reason.message : 'The document service could not complete this request. Your draft is preserved; retry.' });
});
setInterval(() => { for (const [uid, usage] of rate) if (usage.until < Date.now()) rate.delete(uid); }, 60000).unref();
app.listen(Number(process.env.PORT || 8080), '0.0.0.0', () => log('document_service_started'));
