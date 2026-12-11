import { apiRequest } from './auth';
import { z } from 'zod';
import type { ApplicationScan } from './applicationPage';
import { isWeakFieldLabel, type DetectedField } from './fields';
import { diagnostic } from './diagnostics';

export const extractionSchema = z.object({ company: z.string(), role: z.string(), description: z.string(), fields: z.array(z.object({ sourceIds: z.array(z.string()).min(1), label: z.string().min(1), description: z.string(), required: z.boolean() })) });
type Capture = NonNullable<ApplicationScan['captures']>[number];

export function needsExtraction(field: DetectedField, allFields: readonly DetectedField[]): boolean {
  if (isWeakFieldLabel(field.label)) return true;
  // Standalone checkboxes with clean labels (e.g. "iOS") may be options of one multi-select group.
  if (field.type === 'checkbox') return true;
  if (field.type === 'file' && !/\b(resume|cv|curriculum|cover\s*letter)\b/i.test(field.label)) return true;
  if (['select', 'choice'].includes(field.type) && /^(?:select|choose|option|none|--)/i.test(field.label.trim())) return true;
  const normalizedLabel = field.label.trim().toLowerCase();
  const duplicate = allFields.filter((other) => other !== field && other.type === field.type && other.label.trim().toLowerCase() === normalizedLabel);
  if (duplicate.length > 0 && !field.section?.trim() && !field.description?.trim()) return true;
  return false;
}

function browserField({ context: _context, contextId: _contextId, ...field }: Capture['fields'][number]): DetectedField {
  return { ...field, sourceIds: [field.id] };
}

export function normalizeExtraction(capture: Capture, result: z.infer<typeof extractionSchema>): DetectedField[] {
  const sourcesById = new Map(capture.fields.map((field) => [field.id, field]));
  const references = new Map<string, number>();
  for (const { sourceIds } of result.fields) {
  for (const id of sourceIds) references.set(id, (references.get(id) ?? 0) + 1);
  }
  const used = new Set<string>();
  const fields = result.fields.flatMap((question): DetectedField[] => {
  // Discard the whole proposed group if any of its references are ambiguous.
  // The browser still provides the original controls separately below.
  if (question.sourceIds.some((id) => !sourcesById.has(id) || references.get(id) !== 1)) return [];
  const sources = question.sourceIds.map((id) => sourcesById.get(id)!);
  for (const { id } of sources) used.add(id);
  const mergedCheckboxes = sources.every((field) => ['checkbox', 'checkbox-group'].includes(field.type)) && (sources.length > 1 || sources[0].type === 'checkbox-group');
  if (sources.length > 1 && !mergedCheckboxes) {
    // A model may combine "Phone" country/number or first/last name under
    // one heading. These still need separate live control targets and answers.
    // Preserve each browser candidate rather than aborting the application or
    // assigning the shared AI label/required flag to every child control.
    return sources.map(browserField);
  }
  const options = mergedCheckboxes ? sources.flatMap((field) => field.type === 'checkbox-group' ? field.options : [field.label]) : sources[0].options;
  const hash = question.sourceIds.join('|').split('').reduce((value, char) => Math.imul(value ^ char.charCodeAt(0), 16777619), 2166136261) >>> 0;
  const { context: _context, contextId: _contextId, ...first } = sources[0];
  const label = sources.length === 1 && !isWeakFieldLabel(first.label) ? first.label : question.label;
  return [{ ...first, id: sources.length === 1 ? first.id : `extracted-${hash.toString(36)}`, sourceIds: question.sourceIds, label, description: question.description, required: sources.some((source) => source.required) || question.required, type: mergedCheckboxes ? 'checkbox-group' : first.type, options, currentValue: mergedCheckboxes ? '' : first.currentValue }];
  });
  const unmatched = capture.fields.filter((field) => !used.has(field.id));
  const unknownReferences = [...references.keys()].filter((id) => !sourcesById.has(id)).length;
  const duplicateReferences = [...references.values()].filter((count) => count > 1).length;
  if (unmatched.length || unknownReferences || duplicateReferences) {
  diagnostic('extraction_references_recovered', { browserFields: unmatched.length, unknownReferences, duplicateReferences });
  }
  return fields.concat(unmatched.map(browserField));
}

async function infer(capture: { title: string; url: string; text: string; candidates: unknown[]; repair: boolean }, allowCloud: boolean) {
  if (!allowCloud) throw new Error('Connect the ApplyAI API to extract application questions.');
  return extractionSchema.parse(await apiRequest('applications/extract', 'POST', capture));
}

export async function extractApplication(scan: ApplicationScan, allowCloud: boolean, progress: (text: string) => void, generate = infer): Promise<ApplicationScan> {
  if (!scan.captures?.length) throw new Error('The page capture is missing. Refresh the application page and retry Autofill.');
  const fields: DetectedField[] = []; const descriptions: string[] = []; let company = scan.company; let role = scan.role;
  for (const capture of scan.captures!) {
    const order = new Map(capture.fields.map((field, index) => [field.id, index]));
    const toExtract = capture.fields.filter((field) => needsExtraction(field, capture.fields));
    const passthrough = capture.fields.filter((field) => !toExtract.includes(field)).map(browserField);
    const needsJobContext = !scan.description?.trim() && capture.text.trim().length > 0;
    if (!toExtract.length && !needsJobContext) {
      fields.push(...passthrough.map((field) => ({ ...field, id: `frame-${capture.frameId}-${field.id}`, frameId: capture.frameId, frameFieldId: field.id })));
      continue;
    }
    const textChunks = needsJobContext ? (capture.text.match(/[\s\S]{1,10000}/g) ?? ['']) : [];
    const batches: Capture['fields'][] = [];
    let batch: Capture['fields'] = []; let size = 0;
    const groups = new Map<string, Capture['fields']>();
    for (const field of toExtract) { const key = field.contextId || field.id; groups.set(key, [...(groups.get(key) ?? []), field]); }
    for (const group of groups.values()) { const length = JSON.stringify(group).length; if (batch.length && (size + length > 14000 || batch.length + group.length > 20)) { batches.push(batch); batch = []; size = 0; } batch.push(...group); size += length; }
    if (batch.length) batches.push(batch);
    const count = Math.max(textChunks.length, batches.length);
    const extractedForCapture: DetectedField[] = [];
    for (let index = 0; index < count; index++) {
      progress(`Understanding application section ${index + 1} of ${count}…`);
      const part = { ...capture, text: textChunks[index] ?? '', fields: batches[index] ?? [] };
      const prompt = (section: Capture, repair = false) => ({
          title: scan.title?.slice(0, 1000) ?? '', url: scan.url.slice(0, 3000), text: section.text, repair,
          candidates: section.fields.map(({ id, context, contextId, label, type, options, required }) => ({ sourceId: id, context, contextId, label, type, options, required })),
        });
      const result = await generate(prompt(part), allowCloud);
      let normalized = normalizeExtraction(part, result);
      const weak = normalized.filter((field) => isWeakFieldLabel(field.label));
      if (weak.length) {
        const sourceIds = new Set(weak.flatMap((field) => field.sourceIds ?? []));
        const repairPart = { ...part, fields: part.fields.filter((field) => sourceIds.has(field.id)) };
        diagnostic('extraction_label_repair_started', { sourceIds: [...sourceIds] });
        progress(`Recovering question text for ${weak.length} poorly identified fields…`);
        try {
          const repaired = normalizeExtraction(repairPart, await generate(prompt(repairPart, true), allowCloud));
          normalized = normalized.filter((field) => !weak.includes(field)).concat(repaired);
        } catch (error) { diagnostic('extraction_label_repair_failed', { sourceIds: [...sourceIds], errorType: error instanceof Error ? error.name : 'UnknownError' }); }
        diagnostic('extraction_label_repair_finished', { unresolvedSourceIds: normalized.filter((field) => isWeakFieldLabel(field.label)).flatMap((field) => field.sourceIds ?? []) });
      }
      extractedForCapture.push(...normalized);
      if (result.description.trim()) descriptions.push(result.description.trim());
      if (result.company.trim()) company = result.company.trim(); if (result.role.trim()) role = result.role.trim();
    }
    const combined = [...passthrough, ...extractedForCapture]
      .sort((left, right) => (order.get(left.sourceIds?.[0] ?? left.id) ?? 0) - (order.get(right.sourceIds?.[0] ?? right.id) ?? 0));
    fields.push(...combined.map((field) => ({ ...field, id: `frame-${capture.frameId}-${field.id}`, frameId: capture.frameId, frameFieldId: field.id })));
  }
  const description = descriptions.join('\n\n') || scan.description || '';
  return { ...scan, captures: undefined, fields, company, role, description, contextWarning: description ? undefined : 'No job description could be extracted from the captured application.' };
}
