import { z } from 'zod';
import { apiRequest } from './auth';
import { base64ToBytes } from './binary';
import { workflowJob, type WorkflowJob } from './workflowApi';

const linkSchema = z.object({ label: z.string().min(1).max(80), url: z.string().min(1).max(2000) }).strict();
const sectionSchema = z.object({
  section: z.enum(['education', 'skills', 'experience', 'projects', 'achievements']),
  title: z.string().max(500),
  subtitle: z.string().max(500),
  location: z.string().max(300),
  start_date: z.string().max(100),
  end_date: z.string().max(100),
  text: z.string().max(4000),
  bullets: z.array(z.string().max(2000)).max(40),
  links: z.array(linkSchema).max(10),
}).strict();
const documentSchema = z.object({ sections: z.array(sectionSchema).min(1).max(100) }).strict();
const builtSchema = z.object({
  resume: documentSchema,
  latex: z.string().min(1).max(100_000),
  pdf_base64: z.string().min(1),
  base_resume_id: z.string().min(1).max(100),
}).strict();
const savedSchema = z.object({ id: z.string().min(1).max(100) }).strict();

export type ResumeSectionsDocument = z.infer<typeof documentSchema>;

export interface BuiltResume {
  resume: ResumeSectionsDocument;
  latex: string;
  pdf: Uint8Array;
  baseResumeId: string;
}

export async function buildResumeForJob(input: {
  job: WorkflowJob;
  instruction: string;
  name: string;
  text: string;
  format: 'tex' | 'text';
  resumeId?: string;
  documentVersionId?: string;
}, uid?: string): Promise<BuiltResume> {
  const response = await apiRequest<unknown>('resumes/build', 'POST', {
    job: workflowJob(input.job),
    instruction: input.instruction.trim().slice(0, 4000),
    name: input.name.trim().slice(0, 120) || 'My resume',
    ...(input.resumeId ? { resume_id: input.resumeId } : {}),
    ...(input.documentVersionId ? { document_version_id: input.documentVersionId } : {}),
    ...(input.resumeId ? {} : { text: input.text.slice(0, 100_000), format: input.format }),
  }, uid);
  const parsed = builtSchema.parse(response);
  const pdf = base64ToBytes(parsed.pdf_base64);
  if (new TextDecoder().decode(pdf.subarray(0, 5)) !== '%PDF-') {
    throw new Error('The resume builder returned an invalid PDF.');
  }
  return { resume: parsed.resume, latex: parsed.latex, pdf, baseResumeId: parsed.base_resume_id };
}

export async function saveStructuredResume(uid: string, input: {
  name: string;
  document: ResumeSectionsDocument;
  parentId?: string;
  documentVersionId?: string;
  pdfFileId?: string;
}): Promise<string> {
  const response = await apiRequest<unknown>('resumes', 'POST', {
    name: input.name.trim().slice(0, 120),
    document: input.document,
    ...(input.parentId ? { parent_id: input.parentId } : {}),
    ...(input.documentVersionId ? { document_version_id: input.documentVersionId } : {}),
    ...(input.pdfFileId ? { pdf_file_id: input.pdfFileId } : {}),
  }, uid);
  return savedSchema.parse(response).id;
}
