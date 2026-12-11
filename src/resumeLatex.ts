import { continueWorkflow, startWorkflow, workflowJob, type WorkflowJob, type WorkflowSession } from './workflowApi';

export type LatexConversation = { context: string; session: WorkflowSession<{ latex: string }> };

export async function generateLatexResume(input: {
  template: string; job: WorkflowJob; instruction: string; resumeFileId?: string;
}, conversation?: LatexConversation, uid?: string): Promise<LatexConversation> {
  const body = { template: input.template, job: workflowJob(input.job), resume_file_id: input.resumeFileId };
  const context = JSON.stringify(body);
  const instruction = input.instruction.trim() || 'Tailor the resume to this job using the available evidence.';
  const previous = conversation?.context === context ? conversation.session : undefined;
  const session = await continueWorkflow(previous, instruction, () =>
    startWorkflow<{ latex: string }>('resumes/tailor', { ...body, instruction, format: 'latex' }, uid), uid);
  return { context, session };
}
