import { describe, expect, it, vi } from 'vitest';
import { runPlanner } from '../plannerGraph';
import { createAnswerStreamParser, makePlannerPrompt, savedPlan, validateProposal, fitsControl, type PlannerInput, type Proposal } from '../planner';
import { emptyProfile, resumeProfileSchema, workExperienceSchema } from '../profile';
import { emptyPreferences } from '../preferences';
import type { DetectedField } from '../fields';

const field = (id: string, label: string, type = 'text', options: string[] = []): DetectedField => ({ id, label, type, options, required: true, selector: '' });
function input(fields: DetectedField[], allowCloud = false): PlannerInput {
  return { fields, profile: resumeProfileSchema.parse({ ...emptyProfile(), fullName: 'Jordan Lee', email: 'jordan@example.com', city: 'Chicago', state: 'IL', postalCode: '60601', linkedin: 'linkedin.com/in/jordan', skills: ['TypeScript'], workExperience: ['Built internal dashboards.'] }), preferences: { ...emptyPreferences(), requiresSponsorship: 'no' }, job: { company: 'Illumio', role: 'Engineering Intern' }, allowCloud };
}
const proposal = (fieldId: string, kind: Proposal['kind'], keys: string[], draft = ''): Proposal => ({ fieldId, kind, keys, draft, reason: 'Based on saved facts.' });
const response = (...answers: Proposal[]) => JSON.stringify({ answers });

describe('complete contextual answers', () => {
  it('accepts job-based internship interests as a single multi-select answer', () => {
    const control = field('tracks', 'What type of internship are you interested in?', 'checkbox-group', ['iOS', 'Android']);
    const request = input([control]); request.job.description = 'Mobile internships on iOS and Android.';
    const answer = proposal('tracks', 'answer', ['job.description', 'profile.skills'], '["Android","iOS"]');
    expect(validateProposal(answer, control, request, 'IN_CLOUD')).toMatchObject({ value: '["iOS","Android"]' });
    expect(fitsControl(control, '["React Native"]')).toBe('');
    expect(fitsControl(control, '["iOS","iOS"]')).toBe('');
    expect(fitsControl(control, '[]')).toBe('');
  });
  it('applies domestic relocation willingness to all selected offered US offices', () => {
    const control = field('cities', 'Please indicate all of the locations that you would be interested in relocating to for this position.', 'checkbox-group', ['New York, NY', 'San Francisco, CA']);
    const request = input([control]); request.preferences.willingToRelocateUS = 'yes';
    const answer = { ...proposal('cities', 'answer', ['preferences.willingToRelocateUS'], JSON.stringify(control.options)), relocationCountry: 'US' };
    expect(validateProposal(answer, control, request, 'IN_CLOUD')).toMatchObject({ value: JSON.stringify(control.options), requiresConfirmation: false });
    expect(validateProposal({ ...answer, relocationCountry: 'CA' }, control, request, 'IN_CLOUD')).toBeNull();
  });
  it('calculates prior internships from completed roles and preserves the count even if AI returns unknown', async () => {
    const control = field('count', 'How many prior internships have you had?', 'radio', ['0', '1', '2', '3+']);
    const request = input([control], true);
    request.profile.workExperience = [0, 1, 2, 3].map((index) => workExperienceSchema.parse({ id: `intern-${index}`, jobType: 'Internship', jobTitle: 'Engineer Intern' }));
    request.profile.workExperience.push(workExperienceSchema.parse({ id: 'current', jobType: 'Internship', current: true }), workExperienceSchema.parse({ id: 'fulltime', jobType: 'Full-time', jobTitle: 'Engineer' }));
    const cloud = vi.fn().mockResolvedValue(response(proposal('count', 'unknown', [])));
    const result = await runPlanner(request, { prepareDevice: async () => false, device: vi.fn(), cloud });
    expect(result.entries[0]).toMatchObject({ value: '3+', source: 'saved', evidence: ['profile.workExperience'] });
    expect(JSON.parse(cloud.mock.calls[0][0].split('DATA:\n')[1]).derivedFacts.priorInternshipCount).toBe(4);
    request.profile.workExperience = [workExperienceSchema.parse({ id: 'only-job', jobType: 'Full-time', jobTitle: 'Founder' })];
    expect(savedPlan(request)[0].value).toBe('0');
    request.profile.workExperience = [];
    expect(savedPlan(request)[0].value).toBe('');
  });
  it('preserves a valid previous answer when a new generation cannot supply it', async () => {
    const control = field('tracks', 'What type of internship are you interested in?', 'checkbox-group', ['iOS', 'Android']);
    const request = input([control], true); request.previousAnswers = { tracks: '["iOS","Android"]' };
    const result = await runPlanner(request, { prepareDevice: async () => false, device: vi.fn(), cloud: async () => response(proposal('tracks', 'unknown', [])) });
    expect(result.entries[0]).toMatchObject({ value: '["iOS","Android"]', evidence: ['workspace.answer'] });
    request.previousAnswers = { tracks: '["Web"]' };
    expect(savedPlan(request)[0].value).toBe('');
  });
});

describe('saved logistics defaults', () => {
  const office = field('office', 'We work from our offices on Mondays, Tuesdays, and Thursdays (Anchor Days). If you need an accommodation, we’ll partner with you and explore reasonable options consistent with applicable law. Are you able to commit to working from one of our offices on Anchor Days each week?', 'choice', ['Yes', 'No']);
  const relocation = field('move', 'This role requires that you are willing to relocate to one of the following locations New York, NY, USA or San Francisco, CA, USA. Please confirm that you are willing to relocate for this role?', 'choice', ['Yes', 'No']);
  it('passes both saved defaults in the single request and accepts automatic Yes answers', async () => {
    const request = input([office, relocation], true);
    request.preferences.requiredOfficeAttendance = 'yes';
    request.preferences.willingToRelocateUS = 'yes';
    const cloud = vi.fn().mockResolvedValue(response(proposal('office', 'answer', ['preferences.requiredOfficeAttendance'], 'Yes'), { ...proposal('move', 'answer', ['preferences.willingToRelocateUS'], 'Yes'), relocationCountry: 'US' }));
    const plan = await runPlanner(request, { prepareDevice: async () => false, device: vi.fn(), cloud });
    expect(plan.entries.every((entry) => entry.value === 'Yes' && entry.status === 'ready' && !entry.requiresConfirmation)).toBe(true);
    const prompt = cloud.mock.calls[0][0];
    expect(JSON.parse(prompt.split('DATA:\n')[1]).preferences).toMatchObject({ requiredOfficeAttendance: 'Yes', willingToRelocateUS: 'Yes' });
    expect(prompt).toContain('Anchor Days');
    expect(prompt).toContain('destination is outside the US or unclear');
    expect(cloud).toHaveBeenCalledOnce();
  });
  it('requires a saved preference and rejects an answer contradicting it', () => {
    const request = input([office]);
    const answer = proposal('office', 'answer', ['preferences.requiredOfficeAttendance'], 'Yes');
    expect(validateProposal(answer, office, request, 'IN_CLOUD')).toBeNull();
    request.preferences.requiredOfficeAttendance = 'no';
    expect(validateProposal(answer, office, request, 'IN_CLOUD')).toBeNull();
    expect(validateProposal({ ...answer, draft: 'No' }, office, request, 'IN_CLOUD')).toMatchObject({ value: 'No', status: 'ready', requiresConfirmation: false });
  });
  it('requires a US destination before applying the domestic relocation default', () => {
    const request = input([relocation]); request.preferences.willingToRelocateUS = 'yes';
    const answer = proposal('move', 'answer', ['preferences.willingToRelocateUS'], 'Yes');
    expect(validateProposal(answer, relocation, request, 'IN_CLOUD')).toBeNull();
    expect(validateProposal({ ...answer, relocationCountry: 'CA' }, relocation, request, 'IN_CLOUD')).toBeNull();
    expect(validateProposal({ ...answer, relocationCountry: 'US' }, relocation, request, 'IN_CLOUD')).toMatchObject({ value: 'Yes', status: 'ready' });
  });
  it('rejects logistics preferences as evidence for eligibility, demographics or an unrelated preference', () => {
    const request = input([]); request.preferences.requiredOfficeAttendance = 'yes'; request.preferences.willingToRelocateUS = 'yes';
    for (const label of ['Do you require sponsorship?', 'Are you authorized to work lawfully?', 'Do you have a disability?', 'Are you a citizen of the United States?', 'Do you prefer remote work?']) {
      const control = field('other', label, 'choice', ['Yes', 'No']);
      for (const key of ['requiredOfficeAttendance', 'willingToRelocateUS']) expect(validateProposal(proposal('other', 'answer', [`preferences.${key}`], 'Yes'), control, request, 'IN_CLOUD')).toBeNull();
    }
  });
});

it('withholds opted-out sensitive page values and incomplete-context career prose', () => {
  const request = input([{ ...field('1', 'Gender', 'radio', ['Male', 'Female']), currentValue: 'Male' }]);
  const data = JSON.parse(makePlannerPrompt(request).split('DATA:\n')[1]);
  expect(data.fixedAnswers[0].value).not.toBe('Male');
  request.draftsAllowed = false;
  expect(validateProposal(proposal('2', 'answer', ['profile.skills'], 'I develop TypeScript tools.'), field('2', 'Share an example of relevant work', 'textarea'), request, 'IN_CLOUD')).toBeNull();
});

it('includes optional, manual and fixed questions with all control constraints in the same request', async () => {
  const fields = [field('1', 'Full name'), { ...field('2', 'Optional narrative', 'textarea'), required: false, maxLength: 400, description: 'Explain your experience', section: 'Career' }, field('3', 'Resume', 'file'), field('4', 'Cover letter', 'textarea')];
  const request = input(fields, true); request.fixedAnswers = { '1': 'Reviewed name' };
  const cloud = vi.fn().mockResolvedValue(response(...fields.map((f) => proposal(f.id, 'unknown', []))));
  const result = await runPlanner(request, { prepareDevice: async () => false, device: vi.fn(), cloud });
  const data = JSON.parse(cloud.mock.calls[0][0].split('DATA:\n')[1]);
  expect(data.fields.map((f: DetectedField) => f.id)).toEqual(fields.map((f) => f.id));
  expect(data.targetIds).toEqual(fields.map((f) => f.id));
  expect(data.fields[1]).toMatchObject({ required: false, maxLength: 400, description: 'Explain your experience', section: 'Career' });
  expect(data.fixedAnswers[0]).toMatchObject({ value: 'Reviewed name', fixed: true });
  expect(result.entries[0]).toMatchObject({ value: 'Reviewed name', source: 'user' });
  expect(result.entries.slice(2).every((entry) => entry.status === 'manual')).toBe(true);
});

it('accepts dashboard-profile answers and exact options while rejecting resume text and unsupported eligibility guesses', () => {
  const request = input([]); request.profile.portfolio = 'https://github.com/jordan-example';
  expect(validateProposal(proposal('1', 'answer', ['profile.portfolio'], 'https://github.com/jordan-example'), field('1', 'GitHub URL', 'url'), request, 'IN_CLOUD')).toMatchObject({ value: 'https://github.com/jordan-example', evidence: ['profile.portfolio'], status: 'needs_review' });
  expect(validateProposal(proposal('1', 'answer', ['resumeText'], 'https://github.com/jordan-example'), field('1', 'GitHub URL', 'url'), request, 'IN_CLOUD')).toBeNull();
  expect(validateProposal(proposal('2', 'answer', ['profile.country'], 'Yes'), field('2', 'Are you a citizen?', 'choice', ['Yes', 'No']), request, 'IN_CLOUD')).toBeNull();
  expect(validateProposal(proposal('3', 'answer', ['profile.postalCode'], '60601'), field('3', 'Mail routing code', 'select', ['10001', '90210']), request, 'IN_CLOUD')).toBeNull();
  expect(validateProposal(proposal('4', 'answer', ['profile.missing'], 'Invented fact'), field('4', 'Other question'), request, 'IN_CLOUD')).toBeNull();
});

it('reports missing, duplicate and unknown IDs without losing the complete workspace', async () => {
  const request = input([field('1', 'Email'), field('2', 'Full name'), field('3', 'Resume', 'file')], true);
  const cloud = vi.fn().mockResolvedValue(response(proposal('1', 'profile', ['email']), proposal('1', 'profile', ['city']), proposal('foreign', 'unknown', [])));
  const result = await runPlanner(request, { prepareDevice: async () => false, device: vi.fn(), cloud });
  expect(result.entries).toHaveLength(3);
  expect(result.entries[0]).toMatchObject({ value: '', status: 'needs_user', reason: expect.stringContaining('duplicate') });
  expect(result.entries[1]).toMatchObject({ value: '', status: 'needs_user', reason: expect.stringContaining('did not return') });
  expect(result.entries[2].status).toBe('manual');
  expect(result.coverage).toEqual({ sent: 3, returned: 0 });
  expect(result.warnings.join(' ')).toContain('unknown question IDs');
  expect(cloud).toHaveBeenCalledOnce();
});

describe('application planning graph', () => {
  it('sends all fields to one provider even when saved facts cover the form', async () => {
    const request = input([field('name', 'Full name'), field('email', 'Email'), field('gender', 'Gender', 'radio', ['Man', 'Woman'])], true);
    request.preferences.gender = 'Male'; request.preferences.eeoOptIn = true;
    const cloud = vi.fn().mockResolvedValue(response(
      { ...proposal('name', 'answer', ['profile.fullName'], 'Jordan Lee') },
      { ...proposal('email', 'answer', ['profile.email'], 'jordan@example.com') },
      { ...proposal('gender', 'answer', ['preferences.gender']), option: 'Man' },
    ));
    const device = vi.fn();
    const result = await runPlanner(request, { prepareDevice: async () => false, device, cloud });
    expect(cloud).toHaveBeenCalledOnce(); expect(device).not.toHaveBeenCalled();
    expect(result.attempts).toEqual(['IN_CLOUD']);
    expect(result.entries.map((entry) => entry.value)).toEqual(['Jordan Lee', 'jordan@example.com', 'Man']);
    expect(result.entries.every((entry) => entry.source === 'IN_CLOUD')).toBe(true);
    const data = JSON.parse(cloud.mock.calls[0][0].split('DATA:\n')[1]);
    expect(data.targetIds).toEqual(['name', 'email', 'gender']);
    expect(data.fixedAnswers).toEqual([]);
    expect(data.fields).toHaveLength(3);
  });

  it('maps factual answers with incomplete job context while withholding narrative drafts', async () => {
    const request = input([field('1', 'Your professional network page'), field('2', 'Why hire you?', 'textarea')]);
    request.draftsAllowed = false;
    const result = await runPlanner(request, { prepareDevice: async () => true, device: vi.fn().mockResolvedValue(response(proposal('1', 'profile', ['linkedin']), proposal('2', 'draft', ['skills'], 'I build TypeScript systems.'))), cloud: vi.fn() });
    expect(result.entries[0].value).toBe('https://linkedin.com/in/jordan');
    expect(result.entries[1].value).toBe('');
    expect(result.attempts).toHaveLength(1);
  });
  it('allows unfamiliar descriptive wording but rejects narrative answers to known factual questions', () => {
    const request = input([]);
    expect(validateProposal(proposal('1', 'draft', ['workExperience'], 'My dashboard work provides relevant experience.'), field('1', 'Give an example of relevant work', 'textarea'), request, 'IN_CLOUD')).toMatchObject({ status: 'needs_review', requiresConfirmation: true });
    expect(validateProposal(proposal('2', 'draft', ['workExperience'], 'I worked on dashboards.'), field('2', 'Do you require sponsorship?', 'textarea'), request, 'IN_CLOUD')).toBeNull();
  });
  it('retains the entire JD, dashboard work history and every question in a single batch without resume text', async () => {
    const request = input([field('1', 'Email'), field('2', 'Why should we hire you?', 'textarea'), field('3', 'Why are you interested?', 'textarea')]);
    request.job.description = 'FULL JD '.repeat(2000) + 'FINAL JD REQUIREMENT';
    request.profile.projects = Array.from({ length: 20 }, (_, index) => `Project ${index} ${'evidence '.repeat(160)}`);
    const device = vi.fn().mockResolvedValue(response(proposal('2', 'draft', ['skills', 'workExperience'], 'I bring TypeScript experience relevant to this role.'), proposal('3', 'draft', ['workExperience'], 'This role aligns with my dashboard development experience.')));
    const cloud = vi.fn();
    const result = await runPlanner(request, { prepareDevice: async () => true, device, cloud });
    const data = JSON.parse(device.mock.calls[0][0].split('DATA:\n')[1]);
    expect(data.job.description).toBe(request.job.description);
    expect(data).not.toHaveProperty('resumeText');
    expect(data.profile.projects).toEqual(request.profile.projects);
    expect(data.profile.workExperience).toBeTruthy();
    expect(data.fields).toHaveLength(3);
    expect(data.targetIds).toEqual(['1', '2', '3']);
    expect(result.entries.slice(1).every((entry) => entry.value && entry.requiresConfirmation && entry.status === 'needs_review')).toBe(true);
    expect(device).toHaveBeenCalledOnce(); expect(cloud).not.toHaveBeenCalled();
  });

  it('keeps manual edits fixed and reports omissions without another generation', async () => {
    const request = input([field('1', 'Preferred city'), field('2', 'Unfamiliar field')], true);
    request.fixedAnswers = { '1': 'My reviewed answer' };
    const device = vi.fn().mockResolvedValue(response(proposal('1', 'profile', ['state'])));
    const cloud = vi.fn().mockResolvedValue(response(proposal('2', 'unknown', [])));
    const result = await runPlanner(request, { prepareDevice: async () => true, device, cloud });
    expect(result.entries[0]).toMatchObject({ value: 'My reviewed answer', source: 'user' });
    expect(result.entries[1]).toMatchObject({ status: 'needs_user', value: '' });
    expect(device).toHaveBeenCalledOnce(); expect(cloud).not.toHaveBeenCalled();
    expect(result.warnings.join(' ')).toContain('omitted');
  });

  it('maps equivalent demographic option wording only from opted-in saved facts and holds it for review', () => {
    const request = input([]); request.preferences.gender = 'Male'; request.preferences.eeoOptIn = true;
    const selected = { ...proposal('1', 'preference', ['gender']), option: 'Man' };
    const control = field('1', 'Gender', 'select', ['Man', 'Woman', 'Prefer not to say']);
    expect(validateProposal(selected, control, request, 'ON_DEVICE')).toMatchObject({ value: 'Man', status: 'needs_review', requiresConfirmation: true, reason: expect.stringContaining('Saved answer: Male') });
    request.preferences.eeoOptIn = false;
    expect(validateProposal(selected, control, request, 'ON_DEVICE')).toBeNull();
  });

  it('prepares no keyword answers and preserves only applicant edits and page values', () => {
    const request = input([field('1', 'Email'), { ...field('2', 'Location'), currentValue: 'Existing city' }, field('3', 'Custom question')]);
    request.fixedAnswers = { '3': 'Explicit answer' };
    expect(savedPlan(request).map((entry) => entry.value)).toEqual(['', 'Existing city', 'Explicit answer']);
  });
  it('runs real LangGraph nodes and maps unfamiliar labels to existing facts on device', async () => {
    const request = input([field('1', 'Where should we consider you based?'), field('2', 'Professional networking page'), field('3', 'Mail routing code')]);
    const device = vi.fn().mockResolvedValue(response(proposal('1', 'profile', ['city', 'state']), proposal('2', 'profile', ['linkedin']), proposal('3', 'profile', ['postalCode'])));
    const cloud = vi.fn(); const progress = vi.fn();
    const result = await runPlanner(request, { prepareDevice: async () => true, device, cloud }, progress);
    expect(result.entries.map((entry) => entry.value)).toEqual(['Chicago, IL', 'https://linkedin.com/in/jordan', '60601']);
    expect(result.entries[0].evidence).toEqual(['profile.city', 'profile.state']);
    expect(result.attempts).toEqual(['ON_DEVICE']);
    expect(progress).toHaveBeenCalledWith('Checking evidence and preparing answers for review…');
    expect(cloud).not.toHaveBeenCalled();
  });

  it('chooses approved cloud before generation and preserves fixed saved answers', async () => {
    const device = vi.fn();
    const cloud = vi.fn().mockResolvedValue(response(proposal('1', 'profile', ['email']), proposal('2', 'profile', ['postalCode'])));
    const result = await runPlanner(input([field('1', 'Email'), field('2', 'Mail routing code')], true), { prepareDevice: async () => false, device, cloud });
    expect(result.attempts).toEqual(['IN_CLOUD']);
    expect(device).not.toHaveBeenCalled();
    expect(cloud).toHaveBeenCalledOnce();
    expect(result.entries.map((entry) => [entry.value, entry.source])).toEqual([['jordan@example.com', 'IN_CLOUD'], ['60601', 'IN_CLOUD']]);
    const data = JSON.parse(cloud.mock.calls[0][0].split('DATA:\n')[1]);
    expect(data.targetIds).toEqual(['1', '2']);
    expect(data.fixedAnswers).toEqual([]);
    expect(data.fields).toHaveLength(2);
  });

  it('never calls the cloud without approval, even after local failure', async () => {
    const cloud = vi.fn();
    const result = await runPlanner(input([field('1', 'Email'), field('2', 'Unfamiliar question')]), { prepareDevice: async () => true, device: vi.fn().mockRejectedValue(new Error('unavailable')), cloud });
    expect(result.entries[0].value).toBe('');
    expect(result.entries[1].status).toBe('needs_user');
    expect(result.warnings).toHaveLength(1);
    expect(cloud).not.toHaveBeenCalled();
  });

  it('does not generate again after invalid local JSON', async () => {
    const cloud = vi.fn().mockRejectedValue(new Error('offline'));
    const result = await runPlanner(input([field('1', 'Email'), field('2', 'Unknown')], true), { prepareDevice: async () => true, device: vi.fn().mockResolvedValue('not JSON'), cloud });
    expect(cloud).not.toHaveBeenCalled();
    expect(result.entries[0].value).toBe('');
    expect(result.attempts).toEqual(['ON_DEVICE']);
    expect(result.warnings).toHaveLength(1);
  });

  it('does not call cloud when the local plan resolves all answerable fields', async () => {
    const cloud = vi.fn();
    await runPlanner(input([field('1', 'Networking profile')], true), { prepareDevice: async () => true, device: vi.fn().mockResolvedValue(response(proposal('1', 'profile', ['linkedin']))), cloud });
    expect(cloud).not.toHaveBeenCalled();
  });

  it('rejects invented keys and values, unknown IDs, and unmatched choices', async () => {
    const result = await runPlanner(input([field('1', 'Mail routing code'), field('2', 'Where do you live?', 'choice', ['London', 'Berlin'])]), {
      prepareDevice: async () => true, device: vi.fn().mockResolvedValue(response(proposal('forged-id', 'profile', ['email']), proposal('1', 'profile', ['zipGuessedByModel'], '99999'), proposal('2', 'profile', ['city']))), cloud: vi.fn(),
    });
    expect(result.entries.every((entry) => !entry.value && entry.status === 'needs_user')).toBe(true);
    expect(result.entries).toHaveLength(2);
  });

  it('includes permitted standing facts but excludes opted-out demographics and storage paths', async () => {
    const request = input([field('1', 'Will we need an immigration petition?', 'choice', ['Yes', 'No'])]);
    request.preferences.visaStatus = 'SAVED_VISA_VALUE';
    request.preferences.gender = 'PRIVATE_GENDER_VALUE';
    request.profile.resumePath = 'PRIVATE_STORAGE_PATH';
    const prompt = makePlannerPrompt(request, ['1']);
    expect(prompt).toContain('requiresSponsorship');
    expect(prompt).toContain('SAVED_VISA_VALUE');
    expect(prompt).not.toContain('PRIVATE_GENDER_VALUE');
    expect(prompt).not.toContain('PRIVATE_STORAGE_PATH');
    const data = JSON.parse(prompt.split('DATA:\n')[1]);
    expect(data).not.toHaveProperty('resumeText');
    expect(data.profile).not.toHaveProperty('university');
    expect(data.profile).not.toHaveProperty('resumePath');
    expect(data.preferences).not.toHaveProperty('gender');
    const result = await runPlanner(request, { prepareDevice: async () => true, device: vi.fn().mockResolvedValue(response(proposal('1', 'preference', ['requiresSponsorship']))), cloud: vi.fn() });
    expect(result.entries[0]).toMatchObject({ value: 'No', requiresConfirmation: true, evidence: ['preferences.requiresSponsorship'] });
  });

  it('blocks model guesses for sensitive facts and withholds demographics without opt-in', () => {
    const request = input([]);
    request.preferences.gender = 'Woman';
    expect(validateProposal(proposal('1', 'profile', ['country']), field('1', 'Are you a citizen?'), request, 'ON_DEVICE')).toBeNull();
    expect(validateProposal(proposal('1', 'preference', ['gender']), field('1', 'Gender'), request, 'IN_CLOUD')).toBeNull();
    expect(validateProposal(proposal('1', 'preference', ['backgroundCheckConsent']), field('1', 'Do you require sponsorship?'), request, 'ON_DEVICE')).toBeNull();
  });

  it('holds career drafts for explicit review and excludes cover letters and files', async () => {
    const result = await runPlanner(input([field('1', 'Describe your leadership experience', 'textarea'), field('2', 'Cover letter', 'textarea'), field('3', 'Resume', 'file')]), {
      prepareDevice: async () => true, device: vi.fn().mockResolvedValue(response(proposal('1', 'draft', ['workExperience'], 'I built internal dashboards.'), proposal('2', 'draft', ['skills'], 'Cover letter prose.'))), cloud: vi.fn(),
    });
    expect(result.entries[0]).toMatchObject({ value: 'I built internal dashboards.', status: 'needs_review', requiresConfirmation: true });
    expect(result.entries.slice(1).every((entry) => entry.status === 'manual' && !entry.value)).toBe(true);
  });

  it('explains missing facts and does not invent a location when only a state is known', async () => {
    const request = input([field('1', 'Your home city')]); request.profile.city = '';
    const result = await runPlanner(request, { prepareDevice: async () => true, device: vi.fn().mockResolvedValue(response({ ...proposal('1', 'unknown', []), reason: 'Please add your city to your profile.' })), cloud: vi.fn() });
    expect(result.entries[0]).toMatchObject({ value: '', reason: 'Please add your city to your profile.', status: 'needs_user' });
    expect(validateProposal(proposal('1', 'profile', ['city', 'state']), request.fields[0], request, 'ON_DEVICE')).toBeNull();
  });

  it('parses streamed answer objects incrementally across arbitrary chunk boundaries', () => {
    const items: unknown[] = [];
    const parser = createAnswerStreamParser((item) => items.push(item));
    const payload = '```json\n{"meta":"answers:[ignore]","answers":[{"fieldId":"1","kind":"answer","keys":["profile.skills"],"draft":"Built \\"fast\\" tools [v1]","reason":"ok"},{"fieldId":"2","kind":"answer","keys":["profile.city"],"draft":"Chicago","reason":"city"}]}\n```';
    for (let index = 0; index < payload.length; index += 7) parser.push(payload.slice(index, index + 7));
    expect(items).toEqual([
      { fieldId: '1', kind: 'answer', keys: ['profile.skills'], draft: 'Built "fast" tools [v1]', reason: 'ok' },
      { fieldId: '2', kind: 'answer', keys: ['profile.city'], draft: 'Chicago', reason: 'city' },
    ]);
    expect(parser.finish()).toBe(payload);
  });

  it('flags conflicting retry answers for already-filled fields without overwriting', async () => {
    const request = input([field('1', 'Preferred city'), field('2', 'Custom question')], true);
    request.filledValues = { '1': 'Chicago, IL' };
    const cloud = vi.fn()
      .mockResolvedValueOnce(response(proposal('1', 'unknown', []), proposal('2', 'unknown', [])))
      .mockResolvedValueOnce(response(proposal('1', 'answer', ['profile.city'], 'Austin'), proposal('2', 'unknown', [])));
    const streamed: { fieldId: string; value: string; conflict?: boolean }[] = [];
    const result = await runPlanner(request, { prepareDevice: async () => false, device: vi.fn(), cloud }, undefined, (entry, _field, meta) => {
      streamed.push({ fieldId: entry.fieldId, value: entry.value, conflict: meta.conflict });
    });
    expect(streamed).toEqual([{ fieldId: '1', value: 'Chicago, IL', conflict: true }]);
    expect(result.entries[0]).toMatchObject({ value: 'Chicago, IL', status: 'needs_review', requiresConfirmation: true });
  });
});
