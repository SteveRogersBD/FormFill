import { getGenerativeModel, InferenceMode } from 'firebase/ai';
import { z } from 'zod';
import { cloudResumeSchema, withTimeout } from './ai';
import { firebaseAppCheckReady, getFirebaseAI, verifyAppCheck } from './firebase';
import { aiSetupError } from './plannerModel';
import { diagnostic } from './diagnostics';
import { applyDocumentEdits, documentTargets, type ResumeDocument, type ResumeTextEdit, type ResumeTextTarget } from './resumeDocument';

const tailoringSchema = z.object({
  explanation: z.string().max(4000),
  edits: z.array(z.object({ id: z.string().max(100), before: z.string().max(20000), after: z.string().max(20000) }).strict()).max(300),
}).strict();

export interface ResumeProposal { document: ResumeDocument; explanation: string; edits: ResumeTextEdit[]; }

export function validateResumeProposal(source: ResumeDocument, targets: ResumeTextTarget[], raw: unknown): ResumeProposal {
  const proposal = tailoringSchema.parse(raw);
  const edits = proposal.edits.filter((edit) => edit.before !== edit.after);
  return { explanation: proposal.explanation, edits, document: applyDocumentEdits(source, targets, edits) };
}
