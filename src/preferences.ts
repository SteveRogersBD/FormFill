import { z } from 'zod';
import rules from '../shared/field-rules.json';

const yesNo = z.enum(['', 'yes', 'no']).default('');
const yesNoUnsure = z.enum(['', 'yes', 'no', 'unsure']).default('');
const yesNoDecline = z.enum(['', 'yes', 'no', 'decline']).default('');

// Standing answers are the questions every portal asks that a resume cannot answer.
// '' means "not set" and prompts the user; 'decline' means the user opted out of a
// voluntary question and must never be asked again.
export const preferencesSchema = z.object({
  workAuthorized: yesNoUnsure,
  requiresSponsorship: yesNoUnsure,
  sponsorshipNowOrFuture: yesNoUnsure,
  sponsorshipFuture: yesNoUnsure,
  visaStatus: z.string().max(120).default(''),
  workAuthExpiry: z.string().max(20).default(''),
  citizenship: z.string().max(120).default(''),
  workCountries: z.string().max(500).default(''),
  usCitizen: yesNoDecline,
  clearanceLevel: z.string().max(120).default(''),
  exportControlEligible: yesNoUnsure,
  inJobCountry: yesNoUnsure,
  desiredSalary: z.string().max(60).default(''),
  salaryCurrency: z.string().max(20).default(''),
  salaryPeriod: z.enum(['', 'year', 'month', 'hour']).default(''),
  currentSalary: z.string().max(60).default(''),
  earliestStartDate: z.string().max(40).default(''),
  noticePeriod: z.string().max(120).default(''),
  willingToRelocate: z.enum(['', 'yes', 'no', 'case_by_case']).default(''),
  requiredOfficeAttendance: yesNo,
  willingToRelocateUS: yesNo,
  remotePreference: z.enum(['', 'remote', 'hybrid', 'onsite', 'flexible']).default(''),
  travelWillingness: z.string().max(60).default(''),
  shiftAvailability: z.string().max(200).default(''),
  driversLicense: yesNoUnsure,
  over18: yesNoUnsure,
  backgroundCheckConsent: yesNoUnsure,
  drugTestConsent: yesNoUnsure,
  criminalRecord: yesNoUnsure,
  criminalRecordExplanation: z.string().max(1000).default(''),
  previouslyEmployedHere: yesNoUnsure,
  relativeEmployedHere: yesNoUnsure,
  boundByNonCompete: yesNoUnsure,
  previouslyApplied: yesNoUnsure,
  howDidYouHear: z.string().max(200).default(''),
  eeoOptIn: z.boolean().default(false),
  gender: z.string().max(120).default(''),
  pronouns: z.string().max(120).default(''),
  transgenderStatus: yesNoDecline,
  sexualOrientation: z.string().max(120).default(''),
  lgbtqIdentity: yesNoDecline,
  raceEthnicity: z.string().max(1000).default(''),
  hispanicLatino: yesNoDecline,
  veteranStatus: z.string().max(120).default(''),
  disabilityStatus: yesNoDecline,
  updatedAt: z.number().optional(),
}).strict();

export type Preferences = z.infer<typeof preferencesSchema>;
export type PreferenceKey = Exclude<keyof Preferences, 'updatedAt'>;
// Everything the dashboard edits as text. The EEO opt-in is a checkbox handled on its own.
export type AnswerKey = Exclude<PreferenceKey, 'eeoOptIn'>;

type Choice = { value: string; label: string };

const YES_NO: Choice[] = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
export const YES_NO_UNSURE: Choice[] = [...YES_NO, { value: 'unsure', label: 'Not sure' }];
const YES_NO_DECLINE: Choice[] = [...YES_NO, { value: 'decline', label: 'Prefer not to say' }];
const CUSTOM_PREFIX = 'custom:';
export const CUSTOM_PREFERENCE_OPTION = '__custom__';

export interface PreferenceField {
  key: AnswerKey;
  label: string;
  hint?: string;
  choices?: Choice[];
  multiline?: boolean;
  multiple?: boolean;
  allowCustom?: boolean;
}

export interface PreferenceGroup {
  id: string;
  eyebrow: string;
  title: string;
  fields: PreferenceField[];
}

// Grouped the way the questions appear on a real portal, so filling this in once
// covers the same facts however the next form phrases them.
export const PREFERENCE_GROUPS: PreferenceGroup[] = [
  {
    id: 'work-eligibility',
    eyebrow: 'WORK ELIGIBILITY',
    title: 'Right to work',
    fields: [
      { key: 'workCountries', label: 'Countries where you want to work', hint: 'Separate multiple countries with commas.' },
      { key: 'usCitizen', label: 'Are you a citizen of the United States?', choices: YES_NO_DECLINE },
      { key: 'workAuthorized', label: 'Are you authorized to work lawfully in the country for the position in which you are applying?', choices: YES_NO_UNSURE },
      { key: 'sponsorshipNowOrFuture', label: 'Will you now or in the future require the employer to commence (‘sponsor’) an immigration case in order to employ you?', hint: 'Used for the Illumio question and equivalent questions from other employers. Answer separately from sponsorship now or future-only sponsorship.', choices: YES_NO_UNSURE },
      { key: 'requiresSponsorship', label: 'Do you require visa sponsorship now?', choices: YES_NO_UNSURE },
      { key: 'sponsorshipFuture', label: 'Will you require sponsorship in the future?', choices: YES_NO_UNSURE },
      { key: 'visaStatus', label: 'Work authorization basis / visa status', hint: 'For example H-1B, F-1 OPT, Green Card, citizen' },
      { key: 'workAuthExpiry', label: 'Work authorization expiry', hint: 'YYYY-MM, leave blank if it does not expire' },
      { key: 'citizenship', label: 'Citizenship' },
      { key: 'clearanceLevel', label: 'Security clearance', hint: 'Leave blank if you do not hold one' },
      { key: 'exportControlEligible', label: 'Eligible under export control rules (ITAR/EAR)?', choices: YES_NO_UNSURE },
      { key: 'inJobCountry', label: 'Are you currently located in the job’s country?', choices: YES_NO_UNSURE },
    ],
  },
  {
    id: 'compensation',
    eyebrow: 'COMPENSATION',
    title: 'Pay expectations',
    fields: [
      { key: 'desiredSalary', label: 'Desired salary', hint: 'A number, or a range' },
      { key: 'salaryCurrency', label: 'Currency', hint: 'For example USD, EUR, GBP' },
      {
        key: 'salaryPeriod',
        label: 'Salary is quoted',
        choices: [
          { value: 'year', label: 'Per year' },
          { value: 'month', label: 'Per month' },
          { value: 'hour', label: 'Per hour' },
        ],
      },
      { key: 'currentSalary', label: 'Current salary', hint: 'Leave blank if you would rather not share it' },
    ],
  },
  {
    id: 'availability',
    eyebrow: 'AVAILABILITY',
    title: 'Start date and conditions',
    fields: [
      { key: 'earliestStartDate', label: 'Earliest start date', hint: 'YYYY-MM-DD' },
      { key: 'noticePeriod', label: 'Notice period', hint: 'For example 2 weeks, 1 month, immediate' },
      { key: 'requiredOfficeAttendance', label: 'Willing to attend the office on the employer’s required days?', hint: 'Used automatically for office schedules, including Anchor Days. This records your willingness to attend, not a request for medical accommodation.', choices: YES_NO },
      { key: 'willingToRelocateUS', label: 'Willing to relocate within the United States?', hint: 'Used automatically for relocation to the advertised US office. International relocation is a separate decision.', choices: YES_NO },
      {
        key: 'willingToRelocate',
        label: 'Willing to relocate?',
        choices: [
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No' },
          { value: 'case_by_case', label: 'Case by case' },
        ],
      },
      {
        key: 'remotePreference',
        label: 'Preferred work arrangement',
        choices: [
          { value: 'remote', label: 'Remote' },
          { value: 'hybrid', label: 'Hybrid' },
          { value: 'onsite', label: 'On-site' },
          { value: 'flexible', label: 'Flexible' },
        ],
      },
      { key: 'travelWillingness', label: 'Travel you accept', hint: 'For example none, up to 25%, frequent' },
      { key: 'shiftAvailability', label: 'Shifts, weekends or on-call you can work', multiline: true },
      { key: 'driversLicense', label: 'Valid driver’s licence?', choices: YES_NO_UNSURE },
    ],
  },
  {
    id: 'background',
    eyebrow: 'BACKGROUND',
    title: 'Screening questions',
    fields: [
      { key: 'over18', label: 'Are you 18 or older?', choices: YES_NO_UNSURE },
      { key: 'backgroundCheckConsent', label: 'Consent to a background check?', choices: YES_NO_UNSURE },
      { key: 'drugTestConsent', label: 'Consent to a drug test?', choices: YES_NO_UNSURE },
      { key: 'criminalRecord', label: 'Have you ever been convicted of a crime?', choices: YES_NO_UNSURE },
      { key: 'criminalRecordExplanation', label: 'Explanation, if you answered yes', multiline: true },
      { key: 'previouslyEmployedHere', label: 'Have you worked at this company before?', choices: YES_NO_UNSURE },
      { key: 'relativeEmployedHere', label: 'Do you have a relative working here?', choices: YES_NO_UNSURE },
      { key: 'boundByNonCompete', label: 'Are you bound by a non-compete?', choices: YES_NO_UNSURE },
      { key: 'previouslyApplied', label: 'Have you applied to this company before?', choices: YES_NO_UNSURE },
      { key: 'howDidYouHear', label: 'How did you hear about the role?', hint: 'For example LinkedIn, referral, company site' },
    ],
  },
  {
    id: 'voluntary',
    eyebrow: 'VOLUNTARY · SKIPPABLE',
    title: 'Equal opportunity questions',
    fields: [
      { key: 'gender', label: 'Gender identity', hint: 'Examples: woman, man, non-binary, or another identity. Choose only what you want to share.', choices: [{ value: 'woman', label: 'Woman' }, { value: 'man', label: 'Man' }, { value: 'non_binary', label: 'Non-binary' }, { value: 'decline', label: 'Prefer not to say' }], allowCustom: true },
      { key: 'pronouns', label: 'Pronouns', hint: 'Examples: she/her, he/him, they/them, or use my name.', choices: [{ value: 'she/her', label: 'She / her' }, { value: 'he/him', label: 'He / him' }, { value: 'they/them', label: 'They / them' }, { value: 'use my name', label: 'Use my name' }, { value: 'decline', label: 'Prefer not to say' }], allowCustom: true },
      { key: 'transgenderStatus', label: 'Are you transgender?', hint: 'Answer based on your own identity. This is voluntary.', choices: YES_NO_DECLINE },
      { key: 'sexualOrientation', label: 'Sexual orientation', hint: 'Examples: straight, gay, lesbian, bisexual, pansexual, or asexual. This is voluntary.', choices: [{ value: 'straight', label: 'Straight / heterosexual' }, { value: 'gay', label: 'Gay' }, { value: 'lesbian', label: 'Lesbian' }, { value: 'bisexual', label: 'Bisexual' }, { value: 'pansexual', label: 'Pansexual' }, { value: 'asexual', label: 'Asexual' }, { value: 'queer', label: 'Queer' }, { value: 'decline', label: 'Prefer not to say' }], allowCustom: true },
      { key: 'lgbtqIdentity', label: 'Do you identify as LGBTQ+?', hint: 'Choose Yes, No, or Prefer not to say based on your own identity.', choices: YES_NO_DECLINE },
      { key: 'raceEthnicity', label: 'Race or ethnicity', hint: 'Select all that apply. Categories vary by application; you can add your own description or choose not to answer.', choices: [{ value: 'American Indian or Alaska Native', label: 'American Indian or Alaska Native' }, { value: 'Asian', label: 'Asian' }, { value: 'Black or African American', label: 'Black or African American' }, { value: 'Hispanic or Latino', label: 'Hispanic or Latino' }, { value: 'Middle Eastern or North African', label: 'Middle Eastern or North African' }, { value: 'Native Hawaiian or Other Pacific Islander', label: 'Native Hawaiian or Other Pacific Islander' }, { value: 'White', label: 'White' }, { value: 'decline', label: 'Prefer not to say' }], multiple: true, allowCustom: true },
      { key: 'hispanicLatino', label: 'Are you Hispanic or Latino?', hint: 'Choose Yes, No, or Prefer not to say.', choices: YES_NO_DECLINE },
      { key: 'veteranStatus', label: 'Veteran status', hint: 'For example, protected veteran, not a protected veteran, or prefer not to answer. Use your application’s wording when it differs.', choices: [{ value: 'protected', label: 'I am a protected veteran' }, { value: 'not_protected', label: 'I am not a protected veteran' }, { value: 'decline', label: 'Prefer not to say' }], allowCustom: true },
      { key: 'disabilityStatus', label: 'Do you have a disability?', hint: 'Choose Yes, No, or Prefer not to say. This is voluntary.', choices: YES_NO_DECLINE },
    ],
  },
];

export function emptyPreferences(): Preferences {
  return preferencesSchema.parse({});
}

export const PREFERENCE_FIELDS: PreferenceField[] = PREFERENCE_GROUPS.flatMap((group) => group.fields);

export const EMPLOYMENT_OVERVIEW_KEYS: AnswerKey[] = ['workCountries', 'usCitizen', 'workAuthorized', 'sponsorshipNowOrFuture', 'visaStatus', 'disabilityStatus', 'lgbtqIdentity', 'gender', 'veteranStatus', 'raceEthnicity', 'hispanicLatino', 'sexualOrientation'];

// Canonical values are stored short ('yes', 'decline') so one answer can be translated
// into whatever wording each portal's options use. The wording table is shared with the
// Python service, which stamps the same text into the answers it resolves.
const answerText = rules.preferenceAnswers as Record<string, string>;

export function preferenceSelections(value: string): string[] {
  const clean = value.trim();
  if (!clean) return [];
  try {
    const parsed: unknown = JSON.parse(clean);
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) return parsed;
  } catch { /* Older accounts store a single text answer. */ }
  return [clean];
}

export function preferenceAnswer(value: string): string {
  return preferenceSelections(value).map((item) => {
    const clean = item.trim();
    if (clean.startsWith(CUSTOM_PREFIX)) return clean.slice(CUSTOM_PREFIX.length).trim();
    return answerText[clean] ?? clean;
  }).filter(Boolean).join(', ');
}

export function customPreferenceAnswer(value: string): string {
  return value.startsWith(CUSTOM_PREFIX) ? value.slice(CUSTOM_PREFIX.length) : value;
}

export function withCustomPreferenceAnswer(value: string): string {
  return `${CUSTOM_PREFIX}${value}`;
}
