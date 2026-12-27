import { continueWorkflow, startWorkflow, workflowJob, type WorkflowJob, type WorkflowSession } from './workflowApi';

export type LatexConversation = { context: string; session: WorkflowSession<{ latex: string; notes?: string[] }> };

export async function generateLatexResume(input: {
  job: WorkflowJob; instruction: string; resumeTex: string;
}, conversation?: LatexConversation, uid?: string): Promise<LatexConversation> {
  const body = { job: workflowJob(input.job), resume_tex: input.resumeTex };
  const context = JSON.stringify(body);
  const instruction = input.instruction.trim() || 'Add supported job keywords and lightly edit project and work bullets. Keep the layout and unchanged text.';
  const previous = conversation?.context === context ? conversation.session : undefined;
  const session = await continueWorkflow(previous, instruction, () =>
    startWorkflow<{ latex: string; notes?: string[] }>('resumes/tailor', { ...body, instruction, format: 'latex' }, uid), uid);
  return { context, session };
}
