import { z } from 'zod';
import { ApiError } from './api';
import { apiRequest } from './auth';
import { resumeFileId, uploadResumePdf } from './data';
import { emptyProfile, resumeProfileSchema, type ResumeProfile } from './profile';
import { documentFromText, resumeDocumentSchema, type ResumeDocument } from './resumeDocument';

const resumeVersionSchema = z.object({
  name: z.string().trim().min(1).max(120),
  profile: resumeProfileSchema,
  document: resumeDocumentSchema.optional(),
  pdfPath: z.string().min(1).max(1000),
  docxPath: z.string().min(1).max(1000).optional(),
  latexSource: z.string().min(1).max(100_000).optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  job: z.object({ company: z.string().max(300), role: z.string().max(500), url: z.string().max(3000) }).optional(),
});

export type ResumeVersion = z.infer<typeof resumeVersionSchema> & { id: string; revision?: number };
export interface ResumeLibrary { versions: ResumeVersion[]; defaultId: string; }

export async function loadResumeDocument(version: ResumeVersion): Promise<ResumeDocument> {
  if (version.document) return resumeDocumentSchema.parse(version.document);
  const [{ getResumeAttachment }, { base64ToBytes }, { extractResumeText }] = await Promise.all([import('./data'), import('./binary'), import('./resumeParser')]);
  const attachment = await getResumeAttachment(version.pdfPath);
  return documentFromText(await extractResumeText(base64ToBytes(attachment.data).buffer));
}

type VersionRow = {
  id: string; name: string; revision: number; is_default: boolean;
  created_at: string; updated_at: string; pdf_file_id: string | null; docx_file_id: string | null;
  document?: Record<string, unknown>; job: ResumeVersion['job'] | Record<string, never>;
};

function versionFromRow(row: VersionRow): ResumeVersion {
  const pdfPath = row.pdf_file_id!;
  return { ...resumeVersionSchema.parse({
    name: row.name, profile: { ...emptyProfile(), ...row.document?.profile as object, resumePath: pdfPath },
    document: row.document?.editorDocument, latexSource: row.document?.latexSource ?? row.document?.latex,
    pdfPath, docxPath: row.docx_file_id ?? undefined,
    createdAt: Date.parse(row.created_at), updatedAt: Date.parse(row.updated_at),
    job: row.job?.url ? row.job : undefined,
  }), id: row.id, revision: row.revision };
}

export async function loadResumeVersion(uid: string, id: string): Promise<ResumeVersion> {
  return versionFromRow(await apiRequest<VersionRow>(`document-versions/${encodeURIComponent(id)}`, 'GET', undefined, uid));
}

export async function loadResumeLibrary(uid: string, kind: 'resume' | 'cover_letter' = 'resume'): Promise<ResumeLibrary> {
  const versions: ResumeVersion[] = [];
  let defaultId = '';
  let offset: number | null = 0;
  while (offset !== null) {
    const page: { versions: VersionRow[]; next_offset: number | null } = await apiRequest(`document-versions?kind=${kind}&offset=${offset}`, 'GET', undefined, uid);
    const rows = await Promise.all(page.versions.filter((row) => row.pdf_file_id).map((row) => row.docx_file_id ? row : apiRequest<VersionRow>(`document-versions/${row.id}`, 'GET', undefined, uid)));
    for (const row of rows) {
      versions.push(versionFromRow(row));
      if (row.is_default) defaultId = row.id;
    }
    offset = page.next_offset;
  }
  return { versions: versions.sort((a, b) => b.updatedAt - a.updatedAt), defaultId };
}

export async function saveResumeVersion(uid: string, input: { name: string; profile: ResumeProfile; document?: ResumeDocument; latexSource?: string; file: File; job?: ResumeVersion['job']; replace?: ResumeVersion; makeDefault?: boolean }): Promise<ResumeVersion> {
  const draft = resumeVersionSchema.parse({
    ...input, pdfPath: 'pending', createdAt: Date.now(), updatedAt: Date.now(),
  });
  if (input.replace && (input.replace.docxPath || !input.replace.revision)) throw new Error('Save this resume as a new version.');
  const pdfId = await uploadResumePdf(input.file, uid);
  const content = { profile: { ...draft.profile, resumePath: pdfId }, editorDocument: draft.document, latexSource: draft.latexSource };
  let row: VersionRow;
  try {
    row = await apiRequest<VersionRow>(input.replace ? `document-versions/resume-files/${input.replace.id}` : 'document-versions/resume-files', input.replace ? 'PATCH' : 'POST', {
      name: draft.name, pdf_file_id: pdfId, content, job: draft.job ?? {}, expected_revision: input.replace?.revision,
    }, uid);
  } catch (reason) {
    // An ambiguous network failure might have happened after the version was saved.
    if (reason instanceof ApiError && reason.status < 500) await apiRequest(`files/${resumeFileId(pdfId)}`, 'DELETE', undefined, uid).catch(() => undefined);
    throw reason;
  }
  if (input.makeDefault) await setDefaultResume(uid, row.id);
  return versionFromRow(row);
}

export function setDefaultResume(uid: string, id: string): Promise<void> {
  return apiRequest(`document-versions/${encodeURIComponent(id)}/default`, 'POST', undefined, uid);
}
