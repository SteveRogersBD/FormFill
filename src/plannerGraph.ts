import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { RunnableLambda } from '@langchain/core/runnables';
import { canPlan, makePlannerPrompt, parseProposals, savedPlan, validateProposal, type InferenceSource, type PlanEntry, type PlannerInput, type PlannerResult } from './planner';

export interface PlannerModels {
  prepareDevice: (prompt: string) => Promise<boolean>;
  device: (prompt: string) => Promise<string>;
  cloud: (prompt: string) => Promise<string>;
}
const State = Annotation.Root({
  input: Annotation<PlannerInput>(),
  entries: Annotation<PlanEntry[]>(),
  warnings: Annotation<string[]>(),
  attempts: Annotation<InferenceSource[]>(),
  source: Annotation<InferenceSource | null>(),
  prompt: Annotation<string>(),
  returned: Annotation<number>(),
});

export async function runPlanner(input: PlannerInput, models: PlannerModels, progress: (message: string) => void = () => {}): Promise<PlannerResult> {
  const graph = new StateGraph(State)
    .addNode('prepare', () => {
      progress('Preparing every question, the complete job description and dashboard profile…');
      const entries = savedPlan(input);
      return { entries, prompt: makePlannerPrompt(input, input.fields.map((field) => field.id), entries), attempts: [], warnings: [] };
    })
    .addNode('select_provider', async (state) => {
      if (!input.fields.length) return { source: null };
      progress('Checking whether the complete application fits the on-device model…');
      let ready = false;
      try { ready = await models.prepareDevice(state.prompt); } catch { /* Select before generating. */ }
      if (ready) return { source: 'ON_DEVICE' as const };
      if (input.allowCloud) return { source: 'IN_CLOUD' as const };
      return { source: null, warnings: ['No AI request was made. The complete application does not fit an available on-device model. Allow cloud AI and analyze again.'] };
    })
    .addNode('generate', async (state) => {
      const source = state.source!;
      progress(`Sending all ${input.fields.length} questions and complete context to ${source === 'ON_DEVICE' ? 'on-device' : 'cloud'} AI in one request…`);
      try {
        const chain = RunnableLambda.from(source === 'ON_DEVICE' ? models.device : models.cloud).pipe(RunnableLambda.from(parseProposals));
        const proposals = await chain.invoke(state.prompt, { runName: 'ApplyAI complete application plan' });
        const ids = new Set(input.fields.map((field) => field.id));
        const counts = new Map<string, number>();
        for (const proposal of proposals) counts.set(proposal.fieldId, (counts.get(proposal.fieldId) ?? 0) + 1);
        const warnings: string[] = [];
        if (proposals.some((proposal) => !ids.has(proposal.fieldId))) warnings.push('AI returned unknown question IDs. Those results were ignored.');
        const entries = state.entries.map((entry) => {
          const field = input.fields.find((field) => field.id === entry.fieldId)!;
          const count = counts.get(entry.fieldId) ?? 0;
          if (count !== 1) {
            warnings.push(`${field.label}: AI ${count ? 'returned duplicate answers' : 'omitted this question'}. Review or enter this answer.`);
            return { ...entry, reason: count ? 'AI returned conflicting duplicate results.' : 'AI did not return this question. Enter an answer or analyze again.' };
          }
          if (entry.value || !canPlan(field)) return entry;
          const proposal = proposals.find((proposal) => proposal.fieldId === entry.fieldId)!;
          return validateProposal(proposal, field, input, source) ?? {
            ...entry, source, reason: proposal.kind === 'unknown' ? proposal.reason || 'Add the missing fact or answer this question yourself.' : 'The AI answer lacked supporting context or did not fit this control. Review and enter an answer.',
          };
        });
        return { entries, warnings, attempts: [source], returned: [...ids].filter((id) => counts.get(id) === 1).length };
      } catch (reason) {
        const detail = reason instanceof Error && reason.name === 'AISetupError' ? `${reason.message} ` : '';
        return { attempts: [source], warnings: [`${detail}AI failed or returned an invalid plan. No second generation was made. Your edited and existing application answers are preserved. Analyze again to retry or enter missing answers.`] };
      }
    })
    .addNode('review', () => { progress('Checking evidence and preparing answers for review…'); return {}; })
    .addEdge(START, 'prepare')
    .addEdge('prepare', 'select_provider')
    .addConditionalEdges('select_provider', (state) => state.source ? 'generate' : 'review', ['generate', 'review'])
    .addEdge('generate', 'review')
    .addEdge('review', END)
    .compile();
  // Graph state and the complete answer plan stay in the panel's session workspace.
  const result = await graph.invoke({ input, entries: [], warnings: [], attempts: [], source: null, prompt: '', returned: 0 }, { recursionLimit: 10 });
  return { entries: result.entries, warnings: result.warnings, attempts: result.attempts, coverage: { sent: result.attempts.length ? input.fields.length : 0, returned: result.returned } };
}
