import { z } from 'zod';
import type { ApplicationScan } from './applicationPage';
import { getResumeAttachment } from './data';
import { loadResumeLibrary } from './resumeVersions';

const contextSchema = z.object({
  id: z.string(), uid: z.string(), tabId: z.number().int(), url: z.string().url(), createdAt: z.number(),
  company: z.string(), role: z.string(), description: z.string(),
  resumeField: z.object({ id: z.string(), frameId: z.number().int() }).optional(),
});
export type ResumeEditorContext = z.infer<typeof contextSchema>;
const attachmentSchema = z.object({ data: z.string().min(1).max(8_000_000), name: z.string().min(1).max(200) });
