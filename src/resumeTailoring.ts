import { z } from 'zod';
import { applyDocumentEdits, documentTargets, type ResumeDocument, type ResumeTextEdit, type ResumeTextTarget } from './resumeDocument';
import { continueWorkflow, startWorkflow, workflowJob, type WorkflowJob, type WorkflowSession } from './workflowApi';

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

type WordDraft = { source_revision: string; edits: ResumeTextEdit[]; notes: string[] };
export type WordConversation = { context: string; session: WorkflowSession<WordDraft> };

export async function tailorOfficeResume(targets: { id: string; text: string; editable?: boolean }[], job: WorkflowJob, instruction: string, options: {
  kind?: 'resume' | 'cover-letter'; revision?: string; conversation?: WordConversation; uid?: string;
} = {}) {
  const input = { job: workflowJob(job), paragraphs: targets, draft_revision: options.revision };
  // Word exports can change archive metadata while every editable paragraph stays the same.
  const context = JSON.stringify([options.kind, input.job, targets]);
  const previous = options.conversation?.context === context ? options.conversation.session : undefined;
  const command = instruction.trim() || (options.kind === 'cover-letter'
    ? 'Tailor the wording and emphasis to this job using the available evidence.'
    : 'Add supported job keywords and lightly edit project and work bullets. Keep the layout and unchanged text.');
  const session = await continueWorkflow(previous, command, () =>
    startWorkflow<WordDraft>(options.kind === 'cover-letter' ? 'cover-letters/draft' : 'resumes/tailor', {
      ...input, instruction: command, ...(options.kind === 'cover-letter' ? {} : { format: 'docx' }),
    }, options.uid), options.uid);
  const sourceRevision = session.session_id === previous?.session_id ? previous.result.source_revision : options.revision;
  if (sourceRevision && session.result.source_revision !== sourceRevision) throw new Error('The editor draft changed. Generate a fresh proposal.');
  const proposal = tailoringSchema.parse({ explanation: session.result.notes.join(' ').slice(0, 4000), edits: session.result.edits });
  return { ...proposal, conversation: { context, session } };
}

export async function tailorResume(source: ResumeDocument, job: WorkflowJob, instruction: string, selection?: ResumeTextTarget[], conversation?: WordConversation) {
  const selected = new Map(selection?.map((target) => [target.index, target]));
  const targets = documentTargets(source).map((target) => selected.get(target.index) ?? target);
  const result = await tailorOfficeResume(targets.map(({ id, index, text }) => ({
    id, text, editable: selected.size ? selected.has(index) : Boolean(text.trim()),
  })), job, instruction, { conversation });
  return { ...validateResumeProposal(source, targets, { explanation: result.explanation, edits: result.edits }), conversation: result.conversation };
}
