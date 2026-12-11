import { z } from 'zod';
import { ApiError, serviceOrigin } from './api';
import { withAccessToken } from './auth';
import { resumeVersionSchema, type ResumeLibrary } from './resumeVersions';
import { emptyProfile } from './profile';

export const documentServiceUrl = serviceOrigin(import.meta.env.VITE_DOCUMENT_SERVICE_URL);
export type OfficeDocumentKind = 'resume' | 'cover-letter';
export interface OfficeSession { id: string; kind: OfficeDocumentKind; revision: string; name: string; sourceVersionId: string; config: { document: { key: string }; [key: string]: unknown }; }
export interface OfficeSnapshot { revision: string; targets: { id: string; text: string }[]; }
const sessionSchema = z.object({ id: z.string().uuid(), kind: z.enum(['resume', 'cover-letter']).default('resume'), revision: z.string().length(64), name: z.string(), sourceVersionId: z.string(), config: z.object({ document: z.object({ key: z.string() }).passthrough() }).passthrough() });

export async function officeRequest(path: string, body?: unknown, binary = false): Promise<unknown> {
  if (!documentServiceUrl) throw new Error('Configure the document service before opening the editor.');
  return withAccessToken(async (token) => {
    const response = await fetch(`${documentServiceUrl}/api/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(180000),
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => ({})) as { error?: string };
      throw new ApiError(failure.error || `Document service request failed (${response.status}). Your draft is preserved.`, response.status);
    }
    return binary ? new Uint8Array(await response.arrayBuffer()) : response.json();
  });
}

export async function officeSession(path: string, body?: unknown): Promise<OfficeSession> {
  return sessionSchema.parse(await officeRequest(path, body)) as OfficeSession;
}

export async function loadCoverLetterLibrary(): Promise<ResumeLibrary> {
  const schema = z.object({ versions: z.array(resumeVersionSchema.omit({ profile: true }).extend({ id: z.string().uuid() })) });
  const { versions } = schema.parse(await officeRequest('cover-letters'));
  return { versions: versions.map((version) => ({ ...version, profile: emptyProfile() })), defaultId: '' };
}
