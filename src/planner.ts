import type { ApplicationSession } from './plannerModel';
import { findProfileValue, isCoverLetterField, isSensitiveField, isWeakFieldLabel, type DetectedField } from './fields';
import { type ResumeProfile } from './profile';
import { preferenceAnswer, preferenceSelections, type AnswerKey, type Preferences } from './preferences';
import { matchQuestion } from './questions';

export type InferenceSource = 'ON_DEVICE' | 'IN_CLOUD';
export interface PlannerInput {
  fields: DetectedField[];
  profile: ResumeProfile;
  preferences: Preferences;
  job: { company: string; role: string; description?: string; url?: string };
  allowCloud: boolean;
  fixedAnswers?: Record<string, string>;
  previousAnswers?: Record<string, string>;
  filledValues?: Record<string, string>;
  draftsAllowed?: boolean;
  userInstruction?: string;
}
export interface PlanEntry {
  fieldId: string;
  value: string;
  status: 'ready' | 'needs_review' | 'needs_user' | 'manual';
  source: 'saved' | 'user' | InferenceSource;
  evidence: string[];
  reason: string;
  requiresConfirmation: boolean;
}
export interface PlannerResult {
  entries: PlanEntry[];
  session?: ApplicationSession;
  warnings: string[];
  attempts: InferenceSource[];
  coverage?: { sent: number; returned: number };
}

const supportedTypes = new Set(['text', 'textarea', 'email', 'tel', 'url', 'number', 'date', 'month', 'select', 'select-one', 'select-multiple', 'radio', 'choice', 'checkbox', 'checkbox-group']);

function equivalentOption(value: string, options: string[]) {
  const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
  const aliases = [
    ['male', 'man'], ['female', 'woman'],
    ['idonotwishtoanswer', 'idontwishtoanswer', 'prefernottosay', 'prefernottoanswer', 'declinetoselfidentify', 'declinetoanswer'],
    ['us', 'usa', 'unitedstates', 'unitedstatesofamerica'], ['uk', 'unitedkingdom', 'greatbritain'],
  ];
  const normalized = normalize(value);
  const direct = options.filter((option) => normalize(option) === normalized);
  if (direct.length === 1) return direct[0];
  const equivalent = new Set(aliases.find((group) => group.includes(normalized)) ?? [normalized]);
  const exact = options.filter((option) => equivalent.has(normalize(option)));
  if (exact.length === 1) return exact[0];
  if (/^(yes|no)$/i.test(value)) {
    const prefixed = options.filter((option) => new RegExp(`^${value}\\b`, 'i').test(option.trim()));
    if (prefixed.length === 1) return prefixed[0];
  }
  return '';
}

export function canPlan(field: DetectedField) {
  return supportedTypes.has(field.type) && !isCoverLetterField(field.label) && !isWeakFieldLabel(field.label);
}

export function needsConfirmation(field: DetectedField) {
  const question = matchQuestion(field.label);
  return isSensitiveField(field.label) || (question && question.sensitivity !== 'standard') || false;
}

export function fitsControl(field: DetectedField, value: string): string {
  if (!value.trim()) return '';
  if (field.type === 'checkbox-group' || field.type === 'select-multiple') {
    try {
      const selected: unknown = JSON.parse(value);
      if (!Array.isArray(selected) || !selected.every((item) => typeof item === 'string') || (field.required && !selected.length)) return '';
      const options = selected.map((item) => equivalentOption(item, field.options));
      if (options.some((item) => !item) || new Set(options).size !== options.length) return '';
      return JSON.stringify(field.options.filter((option) => options.includes(option)));
    } catch { return ''; }
  }
  if (field.maxLength !== undefined && value.length > field.maxLength) return '';
  if (field.options.length) {
    const option = equivalentOption(value, field.options);
    if (!option) return '';
    value = option;
  }
  if (field.type === 'number' && !/^-?\d+(\.\d+)?$/.test(value)) return '';
  if (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return '';
  if (field.type === 'checkbox' && !['true', 'false'].includes(value)) return '';
  if (field.type === 'checkbox' && field.required && value !== 'true') return '';
  if (field.type === 'url' && !/^https?:\/\/\S+$/i.test(value)) return '';
  if (field.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  if (field.type === 'month' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return '';
  if (field.pattern && typeof document !== 'undefined') {
    const control = document.createElement('input');
    control.pattern = field.pattern;
    control.value = value;
    if (!control.checkValidity()) return '';
  }
  if (['number', 'date', 'month'].includes(field.type)) {
    const numeric = field.type === 'number';
    if (field.min && (numeric ? Number(value) < Number(field.min) : value < field.min)) return '';
    if (field.max && (numeric ? Number(value) > Number(field.max) : value > field.max)) return '';
  }
  return value;
}

export function countPriorInternships(profile: ResumeProfile): number | undefined {
  if (!profile.workExperience.length || profile.workExperience.some((entry) => !entry.jobType && !entry.jobTitle.trim())) return undefined;
  return profile.workExperience.filter((entry) => !entry.current && (entry.jobType ? entry.jobType === 'Internship' : /\b(intern|internship)\b/i.test(entry.jobTitle))).length;
}

function priorInternshipAnswer(field: DetectedField, profile: ResumeProfile) {
  if (!/\binternships?\b/i.test(field.label) || !/\b(how many|number of)\b/i.test(field.label) || !/\b(prior|previous|completed|have you|you have)\b/i.test(field.label)) return '';
  const count = countPriorInternships(profile);
  if (count === undefined) return '';
  const exact = fitsControl(field, String(count));
  if (exact) return exact;
  const bucket = field.options.find((option) => {
    const minimum = option.match(/^\s*(\d+)\s*(\+|or more|and above)\s*$/i);
    return minimum ? count >= Number(minimum[1]) : false;
  });
  return bucket || '';
}

const definiteEligibilityKeys = new Set(['workAuthorized', 'requiresSponsorship', 'sponsorshipNowOrFuture', 'sponsorshipFuture']);

function savedEligibilityAnswer(field: DetectedField, input: PlannerInput) {
  const question = matchQuestion(field.label);
  const key = question?.prefKey;
  if (!key || !definiteEligibilityKeys.has(key)) return undefined;
  // Compound/negative wording can reverse the meaning of a saved Yes/No.
  // Leave those to semantic interpretation instead of flipping a personal fact.
  if (/\b(not|without|unless|neither|never)\b/i.test(field.label)) return undefined;
  if (/\bsponsor/i.test(field.label) && /\b(authorized|eligible|authorization)\b/i.test(field.label)) return undefined;
  const stored = input.preferences[key];
  if (stored !== 'yes' && stored !== 'no') return undefined;
  const value = fitsControl(field, field.type === 'checkbox' ? String(stored === 'yes') : preferenceAnswer(stored));
  return value ? { value, evidence: [`preferences.${key}`] } : undefined;
}

export function savedPlan(input: PlannerInput, includeContactDetails = false): PlanEntry[] {
  if (input.fields.length > 200) throw new Error('This form has more than 200 fields. Scan a smaller application step.');
  return input.fields.map((field) => {
    const fixed = input.fixedAnswers?.[field.id];
    const existing = fitsControl(field, field.currentValue || '');
    const standing = savedEligibilityAnswer(field, input);
    const derived = priorInternshipAnswer(field, input.profile);
    const previous = fitsControl(field, input.previousAnswers?.[field.id] ?? '');
    const label = field.label.trim().replace(/\s*[:*]+$/, '').trim();
    const contact = includeContactDetails && !needsConfirmation(field) && !field.options.length
      && /^(?:full name|first name|last name|given name|family name|email(?: address)?|(?:mobile |cell )?phone(?: number)?|linkedin(?: (?:profile|url|link))?|portfolio(?: (?:url|link))?)$/i.test(label)
      ? fitsControl(field, findProfileValue(label, input.profile) ?? '') : '';
    const value = canPlan(field) ? fitsControl(field, fixed ?? (existing || standing?.value || derived || previous || contact)) : '';
    const fromStanding = value && !existing && fixed === undefined && standing;
    const calculated = value && !existing && fixed === undefined && !standing && derived;
    const remembered = value && !existing && fixed === undefined && !standing && !derived && previous;
    const fromContact = value && !existing && fixed === undefined && !standing && !derived && !previous && contact;
    return {
      fieldId: field.id, value, source: fixed !== undefined ? 'user' : 'saved', evidence: fromStanding ? standing!.evidence : value ? [fixed !== undefined ? 'user.answer' : calculated ? 'profile.workExperience' : remembered ? 'workspace.answer' : fromContact ? 'profile' : 'application.answer'] : [],
      status: !canPlan(field) ? 'manual' : value ? 'ready' : 'needs_user',
      reason: !canPlan(field) ? 'Complete this control on the application page.' : fromStanding ? 'Applied your saved eligibility answer directly; AI cannot replace it.' : calculated ? 'Calculated from completed internship roles in your saved work experience.' : remembered ? 'Preserved a valid answer from this unchanged application.' : fromContact ? 'Matched this field to your saved contact details.' : value ? 'Preserved from your application or edited answer.' : includeContactDetails ? 'This question needs your input while AI is unavailable.' : 'Waiting for the complete AI answer plan.',
      requiresConfirmation: needsConfirmation(field),
    };
  });
}

// Models select fact keys. Values for contact details, locations and standing answers
// are assembled here from the reviewed profile, never copied from model prose.
