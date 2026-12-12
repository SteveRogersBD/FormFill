import { continueWorkflow, startWorkflow, workflowJob, type WorkflowJob, type WorkflowSession } from './workflowApi';

export type LatexConversation = { context: string; session: WorkflowSession<{ latex: string }> };

export async function generateLatexResume(input: {
  job: WorkflowJob; instruction: string; resumeTex: string; resumeFileId?: string;
  projectIds?: string[]; experienceIds?: string[];
}, conversation?: LatexConversation, uid?: string): Promise<LatexConversation> {
  const body = {
    job: workflowJob(input.job), resume_tex: input.resumeTex, resume_file_id: input.resumeFileId,
    project_ids: input.projectIds?.length ? [...input.projectIds].sort() : undefined,
    experience_ids: input.experienceIds?.length ? [...input.experienceIds].sort() : undefined,
  };
  const context = JSON.stringify(body);
  const instruction = input.instruction.trim() || 'Tailor the resume to this job using the available evidence.';
  const previous = conversation?.context === context ? conversation.session : undefined;
  const session = await continueWorkflow(previous, instruction, () =>
    startWorkflow<{ latex: string }>('resumes/tailor', { ...body, instruction, format: 'latex' }, uid), uid);
  return { context, session };
}
