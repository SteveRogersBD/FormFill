import { z } from 'zod';
import { getFirebaseServices } from './firebase';
import { resumeVersionSchema, type ResumeLibrary } from './resumeVersions';
import { emptyProfile } from './profile';

export const documentServiceUrl = (import.meta.env.VITE_DOCUMENT_SERVICE_URL || '').replace(/\/$/, '');
export type OfficeDocumentKind = 'resume' | 'cover-letter';
export interface OfficeSession { id: string; kind: OfficeDocumentKind; revision: string; name: string; sourceVersionId: string; config: { document: { key: string }; [key: string]: unknown }; }
export interface OfficeSnapshot { revision: string; targets: { id: string; text: string }[]; }
const sessionSchema = z.object({ id: z.string().uuid(), kind: z.enum(['resume', 'cover-letter']).default('resume'), revision: z.string().length(64), name: z.string(), sourceVersionId: z.string(), config: z.object({ document: z.object({ key: z.string() }).passthrough() }).passthrough() });

export async function officeRequest(path: string, body?: unknown, binary = false): Promise<unknown> {
  const origin = new URL(documentServiceUrl);
  if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) throw new Error('The document service URL must be an HTTPS origin.');
  const { auth } = await getFirebaseServices();
  if (!auth.currentUser) throw new Error('Sign in to ApplyAI before opening the document editor.');
  const response = await fetch(`${documentServiceUrl}/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${await auth.currentUser.getIdToken()}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(180000),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({})) as { error?: string };
    throw Object.assign(new Error(failure.error || `Document service request failed (${response.status}). Your draft is preserved.`), { status: response.status });
  }
  return binary ? new Uint8Array(await response.arrayBuffer()) : response.json();
}

export async function officeSession(path: string, body?: unknown): Promise<OfficeSession> {
  return sessionSchema.parse(await officeRequest(path, body)) as OfficeSession;
}

export async function loadCoverLetterLibrary(): Promise<ResumeLibrary> {
  const schema = z.object({ versions: z.array(resumeVersionSchema.omit({ profile: true }).extend({ id: z.string().uuid() })) });
  const { versions } = schema.parse(await officeRequest('cover-letters'));
  return { versions: versions.map((version) => ({ ...version, profile: emptyProfile() })), defaultId: '' };
}
