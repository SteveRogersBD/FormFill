import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { RunnableLambda } from '@langchain/core/runnables';
import { canPlan, createAnswerStreamParser, fitsControl, makePlannerPrompt, parseProposalBatch, proposalSchema, savedPlan, validateProposal, type InferenceSource, type PlanEntry, type PlannerInput, type PlannerResult, type Proposal, type ValidationProblem } from './planner';
import { diagnostic } from './diagnostics';
import { matchQuestion } from './questions';
import type { DetectedField } from './fields';

export interface PlannerModels {
  prepareDevice: (prompt: string) => Promise<boolean>;
  device: (prompt: string, onChunk?: (chunk: string) => void) => Promise<string>;
  cloud: (prompt: string, onChunk?: (chunk: string) => void) => Promise<string>;
}
export type StreamedAnswerMeta = { attempt: number; conflict?: boolean };
export type EntryCallback = (entry: PlanEntry, field: DetectedField, meta: StreamedAnswerMeta) => void;

function resolveProposalEntry(proposal: Proposal, field: DetectedField, input: PlannerInput, source: InferenceSource, retry: boolean, onReject?: (problem: ValidationProblem) => void) {
  const accepted = validateProposal(proposal, field, input, source, onReject);
  if (!accepted) return null;
  const existingFilled = retry ? input.filledValues?.[field.id] : undefined;
  if (existingFilled && existingFilled !== accepted.value) {
    return {
      entry: {
        ...accepted,
        value: existingFilled,
        status: 'needs_review' as const,
        requiresConfirmation: true,
        reason: `Retry returned a conflicting answer (${accepted.value}) for an already-filled field. Review before submitting.`,
      },
      conflict: true,
    };
  }
  return { entry: accepted, conflict: false };
}
const State = Annotation.Root({
  entries: Annotation<PlanEntry[]>(), warnings: Annotation<string[]>(),
  attempts: Annotation<InferenceSource[]>(), source: Annotation<InferenceSource | null>(),
  sentIds: Annotation<string[]>(), returnedIds: Annotation<string[]>(),
});
type PlanState = typeof State.State;

function pending(input: PlannerInput, entries: PlanEntry[]) {
  return input.fields.filter((field) => canPlan(field) && !entries.find((entry) => entry.fieldId === field.id)?.value && input.fixedAnswers?.[field.id] === undefined);
}

function requestPrompt(input: PlannerInput, entries: PlanEntry[], retry: boolean) {
  const fields = pending(input, entries);
  const prompt = makePlannerPrompt({ ...input, fields }, fields.map((field) => field.id), []);
  return retry ? `${prompt}\nRETRY: This is the only automatic recovery request. Return exactly one answer for each unresolved field. Resolved answers are preserved and are not part of this request. Correct the validation problems below. Missing personal facts must still remain unknown.\n${JSON.stringify(entries.filter((entry) => fields.some((field) => field.id === entry.fieldId)).map((entry) => ({ fieldId: entry.fieldId, previousProblem: entry.reason })))}` : prompt;
}

async function generateBatch(input: PlannerInput, state: PlanState, models: PlannerModels, source: InferenceSource, retry: boolean, onEntry?: EntryCallback) {
  const fields = pending(input, state.entries);
  const ids = new Set(fields.map((field) => field.id));
  const sentIds = [...new Set([...state.sentIds, ...ids])];
  const attempts = [...state.attempts, source];
  const streamedEntries = new Map<string, PlanEntry>();
  const streamedCounts = new Map<string, number>();
  const parser = createAnswerStreamParser((raw) => {
    const item = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } as Record<string, unknown> : undefined;
    const fieldId = item && typeof item.fieldId === 'string' ? item.fieldId : undefined;
    if (!fieldId || !ids.has(fieldId)) return;
    const count = (streamedCounts.get(fieldId) ?? 0) + 1;
    streamedCounts.set(fieldId, count);
    if (count > 1) return;
    if (item && typeof item.reason === 'string' && item.reason.length > 300) item.reason = item.reason.slice(0, 300);
    const parsed = proposalSchema.shape.answers.element.safeParse(item ?? raw);
    if (!parsed.success) return;
    const field = fields.find((candidate) => candidate.id === fieldId);
    const existingEntry = state.entries.find((candidate) => candidate.fieldId === fieldId);
    if (!field || existingEntry?.value) return;
    const resolved = resolveProposalEntry(parsed.data, field, input, source, retry);
    if (!resolved) return;
    streamedEntries.set(fieldId, resolved.entry);
    onEntry?.(resolved.entry, field, { attempt: retry ? 2 : 1, conflict: resolved.conflict });
  });
  diagnostic('ai_batch_started', { attempt: retry ? 2 : 1, source, fieldIds: [...ids] });
  try {
    const runModel = source === 'ON_DEVICE' ? models.device : models.cloud;
    const chain = RunnableLambda.from((prompt: string) => runModel(prompt, onEntry ? (chunk) => parser.push(chunk) : undefined)).pipe(RunnableLambda.from(parseProposalBatch));
    const batch = await chain.invoke(requestPrompt(input, state.entries, retry), { runName: retry ? 'ApplyAI unresolved answer recovery' : 'ApplyAI application plan' });
    for (const issue of batch.issues) diagnostic('ai_answer_schema_rejected', issue);
    const unknownIds = [...batch.counts.keys()].filter((id) => !ids.has(id));
    if (unknownIds.length) diagnostic('ai_unknown_field_ids', { fieldIds: unknownIds });
    const entries = state.entries.map((entry) => {
      // Preserve saved/user answers before inspecting AI coverage or validity.
      if (!ids.has(entry.fieldId) || entry.value) return entry;
      const field = fields.find((field) => field.id === entry.fieldId)!;
      const count = batch.counts.get(field.id) ?? 0;
      const proposal = batch.proposals.find((proposal) => proposal.fieldId === field.id);
      let reason: string;
      let code: string;
      if (count !== 1) {
        code = count ? 'duplicate_answer' : 'omitted_answer';
        reason = count ? 'AI returned multiple answers for this question.' : 'AI omitted this question.';
      } else if (!proposal) {
        code = 'invalid_answer_schema';
        reason = `AI returned invalid answer fields: ${batch.issues.find((issue) => issue.fieldId === field.id)?.paths.join(', ') || 'unknown format'}.`;
      } else {
        const alreadyStreamed = streamedEntries.get(field.id);
        if (alreadyStreamed) {
          diagnostic('answer_accepted', { fieldId: field.id, source, attempt: retry ? 2 : 1, evidenceKeys: alreadyStreamed.evidence });
          return alreadyStreamed;
        }
        const problems: ValidationProblem[] = [];
        const resolved = resolveProposalEntry(proposal, field, input, source, retry, (problem) => problems.push(problem));
        if (resolved) {
          diagnostic('answer_accepted', { fieldId: field.id, source, attempt: retry ? 2 : 1, evidenceKeys: resolved.entry.evidence });
          onEntry?.(resolved.entry, field, { attempt: retry ? 2 : 1, conflict: resolved.conflict });
          return resolved.entry;
        }
        code = problems[0]?.code || 'evidence_or_control_rejected';
        reason = problems[0]?.message || 'The answer did not satisfy the evidence or control requirements.';
        diagnostic('answer_validation_details', { fieldId: field.id, kind: proposal.kind, evidenceKeys: proposal.keys, fitsControl: Boolean(fitsControl(field, proposal.option || proposal.draft)), optionCount: field.options.length });
      }
      diagnostic('answer_unresolved', { fieldId: field.id, label: field.label, stage: 'planning', code, attempt: retry ? 2 : 1 });
      return { ...entry, source, reason };
    });
    const returnedIds = [...new Set([...state.returnedIds, ...batch.proposals.filter((proposal) => ids.has(proposal.fieldId) && batch.counts.get(proposal.fieldId) === 1).map((proposal) => proposal.fieldId)])];
    diagnostic('ai_batch_finished', { attempt: retry ? 2 : 1, requested: fields.length, unresolved: pending(input, entries).length, malformed: batch.issues.length });
    return { entries, attempts, sentIds, returnedIds, warnings: state.warnings };
  } catch (reason) {
    diagnostic('ai_batch_failed', { attempt: retry ? 2 : 1, source, errorType: reason instanceof Error ? reason.name : 'UnknownError' });
    const detail = reason instanceof Error && reason.name === 'AISetupError' ? `${reason.message} ` : '';
    const message = `${detail}AI ${retry ? 'recovery' : 'generation'} failed or returned invalid JSON. Saved and previously resolved answers were preserved.`;
    return { entries: state.entries.map((entry) => ids.has(entry.fieldId) ? { ...entry, reason: message } : entry), attempts, sentIds, returnedIds: state.returnedIds, warnings: [...state.warnings, message] };
  }
}

export async function runPlanner(input: PlannerInput, models: PlannerModels, progress: (message: string) => void = () => {}, onEntry?: EntryCallback): Promise<PlannerResult> {
  const graph = new StateGraph(State)
    .addNode('prepare', () => {
      progress('Applying saved eligibility facts and preserving completed answers…');
      const entries = savedPlan(input);
      for (const entry of entries) {
        const field = input.fields.find((field) => field.id === entry.fieldId)!;
        diagnostic('answer_prepared', { fieldId: field.id, label: field.label, type: field.type, resolved: Boolean(entry.value), evidenceKeys: entry.evidence, matchedPreferenceKey: matchQuestion(field.label)?.prefKey, manual: !canPlan(field) });
      }
      return { entries, warnings: [], attempts: [], sentIds: [], returnedIds: [], source: null };
    })
    .addNode('select_provider', async (state) => {
      if (!pending(input, state.entries).length) return { source: null };
      progress('Selecting AI for the remaining questions…');
      let ready = false;
      try { ready = await models.prepareDevice(requestPrompt(input, state.entries, false)); } catch { /* Cloud needs consent. */ }
      const source = ready ? 'ON_DEVICE' as const : input.allowCloud ? 'IN_CLOUD' as const : null;
      diagnostic('planner_provider_selected', { source, unresolved: pending(input, state.entries).length });
      return { source, warnings: source ? [] : ['Saved answers are ready. Remaining questions need an available on-device model or cloud AI consent.'] };
    })
    .addNode('generate', async (state) => {
      progress(`Preparing ${pending(input, state.entries).length} unanswered questions with AI…`);
      return generateBatch(input, state, models, state.source!, false, onEntry);
    })
    .addNode('retry', async (state) => {
      progress(`Retrying only ${pending(input, state.entries).length} unresolved questions once…`);
      let source = state.source!;
      // The device generation releases its session; recovery needs a new one.
      if (source === 'ON_DEVICE') {
        let ready = false;
        try { ready = await models.prepareDevice(requestPrompt(input, state.entries, true)); } catch { /* Check approved cloud below. */ }
        if (!ready && input.allowCloud) source = 'IN_CLOUD';
        else if (!ready) {
          diagnostic('retry_unavailable', { reason: 'device_unavailable_and_cloud_not_allowed' });
          return { warnings: [...state.warnings, 'Automatic recovery could not start. Completed answers were preserved.'] };
        }
      }
      return generateBatch(input, state, models, source, true, onEntry);
    })
    .addNode('review', (state) => {
      const unresolved = pending(input, state.entries);
      const required = unresolved.filter((field) => field.required);
      diagnostic('planner_complete', { total: input.fields.length, resolved: state.entries.filter((entry) => entry.value).length, unresolved: unresolved.map((field) => ({ fieldId: field.id, label: field.label, required: field.required })), optionalBlank: unresolved.length - required.length, aiCalls: state.attempts.length });
      progress('Answer plan ready. Checking the live controls…');
      const warnings = required.length ? state.warnings : [];
      return { warnings: [...warnings, ...(required.length && state.attempts.length ? [`${required.length} required answer(s) remain unresolved after AI processing. Copy diagnostic logs for details.`] : [])] };
    })
    .addEdge(START, 'prepare').addEdge('prepare', 'select_provider')
    .addConditionalEdges('select_provider', (state) => state.source ? 'generate' : 'review', ['generate', 'review'])
    .addConditionalEdges('generate', (state) => pending(input, state.entries).length ? 'retry' : 'review', ['retry', 'review'])
    .addEdge('retry', 'review').addEdge('review', END).compile();
  const result = await graph.invoke({ entries: [], warnings: [], attempts: [], source: null, sentIds: [], returnedIds: [] }, { recursionLimit: 12 });
  return { entries: result.entries, warnings: result.warnings, attempts: result.attempts, coverage: { sent: result.sentIds.length, returned: result.returnedIds.length } };
}
