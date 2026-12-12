// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../auth';
import { Dashboard } from '../Dashboard';
import { CUSTOM_PREFERENCE_OPTION, emptyPreferences, preferencesSchema } from '../preferences';
import { emptyProfile, resumeProfileSchema, workExperienceSchema } from '../profile';

const mocks = vi.hoisted(() => ({ save: vi.fn(), loadProfile: vi.fn(), loadPreferences: vi.fn(), saveProfile: vi.fn(), saveResume: vi.fn(), parse: vi.fn(), extract: vi.fn(), applications: vi.fn() }));
vi.mock('../data', () => ({
  loadProfile: mocks.loadProfile, listApplications: mocks.applications,
  loadPreferences: mocks.loadPreferences,
  savePreferences: mocks.save, saveProfile: mocks.saveProfile, saveResume: mocks.saveResume,
  deleteApplication: vi.fn(), getResumeUrl: vi.fn(), updateApplication: vi.fn(),
}));
vi.mock('../resumeParser', () => ({ extractProfile: mocks.parse, extractResumeText: async () => 'Full fixture resume with three jobs and projects.' }));
vi.mock('../ai', () => ({ extractResumeWithAI: mocks.extract }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.applications.mockResolvedValue([]);
  mocks.loadProfile.mockResolvedValue(emptyProfile());
  mocks.loadPreferences.mockResolvedValue(preferencesSchema.parse({ requiresSponsorship: 'no', sponsorshipFuture: 'yes' }));
  mocks.saveProfile.mockImplementation(async (profile) => ({ ...profile, updatedAt: 1 }));
  mocks.parse.mockResolvedValue({ ...emptyProfile(), fullName: 'Riley Example' });
});

async function renderDashboard() {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(<Dashboard user={{ uid: 'test-user' } as User} onLogout={async () => {}} />); });
  return { host, root };
}

it('shows saved answers and document names alongside older applications', async () => {
  const older = { id: 'old', company: 'Older company', role: 'Engineer', status: 'submitted', url: 'https://jobs.example.com/older' };
  mocks.applications.mockResolvedValue([older, {
    ...older, id: 'new', url: 'https://jobs.example.com/new',
    details: {
      questions: [{ field_id: 'field', question: 'Why this role?', answer: 'I want to build better tools.' }],
      resume_version: { id: 'resume', name: 'Platform resume' },
      cover_letter_version: { id: 'letter', name: 'Platform cover letter' },
    },
  }]);
  const { host, root } = await renderDashboard();
  try {
    expect(host.querySelectorAll('.application-row')).toHaveLength(2);
    const details = host.querySelectorAll<HTMLDetailsElement>('details.application-details');
    expect(details).toHaveLength(2);
    expect(details[0].textContent).toContain('No answers or document versions were saved for this record.');
    expect(host.querySelector('.application-row a')).toBeNull();
    details[1].querySelector('summary')!.click();
    expect(details[1].open).toBe(true);
    expect(details[1].textContent).toContain('Why this role?');
    expect(details[1].textContent).toContain('I want to build better tools.');
    expect(details[1].textContent).toContain('Platform resume');
    expect(details[1].textContent).toContain('Platform cover letter');
  } finally { await act(async () => root.unmount()); host.remove(); }
});

describe('dashboard profile editors', () => {
  it('keeps project titles and multiple description lines together when editing and saving', async () => {
    const projects = ['Alpha\nBuilt a planner.\nAdded an editor.', 'Beta\nBuilt a tutor.', 'Gamma\nBuilt a recipe tool.'];
    mocks.loadProfile.mockResolvedValue(resumeProfileSchema.parse({ projects }));
    const { host, root } = await renderDashboard();
    try {
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Edit Skills"]')!.click());
      const textarea = [...host.querySelectorAll('textarea')].find((item) => item.placeholder.includes('One project per block'))!;
      expect(textarea.value).toBe(projects.join('\n\n'));
      await act(async () => { textarea.value = textarea.value.replace('Built a tutor.', 'Built a reviewed tutor.'); Simulate.change(textarea); });
      await act(async () => Simulate.submit(host.querySelector('form')!));
      expect(mocks.saveProfile.mock.calls[0][0].projects).toEqual([projects[0], 'Beta\nBuilt a reviewed tutor.', projects[2]]);
    } finally { await act(async () => root.unmount()); host.remove(); }
  });

  it('reviews separate AI jobs and projects and saves their fields after PDF upload fails', async () => {
    mocks.parse.mockResolvedValue({ ...emptyProfile(), fullName: 'Riley Example', linkedin: 'https://linkedin.com/in/riley' });
    const parsed = { ...emptyProfile(), fullName: 'Riley Example', workExperience: ['First Studio', 'Second Lab', 'Third Company'].map((company, index) => workExperienceSchema.parse({ id: `role-${index}`, company, jobTitle: 'Engineer', description: [`Built tools at ${company}.`] })), projects: ['Alpha\nPlanning tool.', 'Beta\nTutor.', 'Gamma\nRecipe tool.'] };
    mocks.extract.mockResolvedValue(parsed);
    mocks.saveResume.mockRejectedValueOnce(new Error('Storage bucket is unavailable.'));
    const { host, root } = await renderDashboard();
    try {
      const file = new File(['fixture'], 'resume.pdf', { type: 'application/pdf' });
      Object.defineProperty(file, 'arrayBuffer', { value: async () => new ArrayBuffer(8) });
      await act(async () => Simulate.change(host.querySelector('input[type="file"]')!, { target: { files: [file] } } as any));
      await act(async () => { await vi.waitFor(() => expect(mocks.parse).toHaveBeenCalledOnce()); });
      const button = (text: string) => [...host.querySelectorAll('button')].find((item) => item.textContent === text)!;
      await act(async () => host.querySelector<HTMLInputElement>('.cloud-consent input')!.click());
      await act(async () => button('Extract resume with AI').click());
      expect(mocks.extract).toHaveBeenCalledWith('Full fixture resume with three jobs and projects.');
      expect(host.querySelectorAll('#experience .timeline-entry')).toHaveLength(3);
      expect(host.textContent).toContain('OpenAI extracted resume details');
      await act(async () => button('Save imported resume').click());
      expect(host.querySelector('[role="alert"]')!.textContent).toContain('Storage bucket is unavailable');
      expect(mocks.saveProfile).not.toHaveBeenCalled();
      await act(async () => button('Save profile only').click());
      expect(mocks.saveProfile).toHaveBeenCalledWith(expect.objectContaining({ workExperience: parsed.workExperience, projects: parsed.projects, linkedin: 'https://linkedin.com/in/riley', resumePath: '' }), 'test-user');
      expect(host.textContent).toContain('reviewed profile is saved');
      expect(mocks.saveResume).toHaveBeenCalledOnce();
    } finally { await act(async () => root.unmount()); host.remove(); }
  });

  it('blocks edits if existing preferences cannot be loaded', async () => {
    mocks.loadPreferences.mockRejectedValueOnce(new Error('Permission denied while loading existing answers.'));
    const { host, root } = await renderDashboard();
    try {
      expect(host.querySelector('[role="alert"]')!.textContent).toContain('Permission denied');
      const edit = host.querySelector<HTMLButtonElement>('[aria-label="Edit Equal Employment"]')!;
      expect(edit.disabled).toBe(true);
      await act(async () => edit.click());
      expect(host.querySelector('[role="dialog"]')).toBeNull();
      expect(mocks.save).not.toHaveBeenCalled();
    } finally { await act(async () => root.unmount()); host.remove(); }
  });
  it('exposes the reference employment questions and saves new answers without enabling sharing', async () => {
    mocks.save.mockImplementation(async (answers) => ({ ...answers, updatedAt: 1 }));
    const { host, root } = await renderDashboard();
    try {
      expect(host.querySelectorAll('.employment-question')).toHaveLength(12);
      expect(host.querySelector('#employment')!.textContent).toContain('Do you identify as LGBTQ+?');
      await act(async () => (host.querySelector('[aria-label="Edit Equal Employment"]') as HTMLButtonElement).click());
      const countries = host.querySelector<HTMLInputElement>('#sa-workCountries input')!;
      const citizen = host.querySelector<HTMLSelectElement>('#sa-usCitizen select')!;
      const identity = host.querySelector<HTMLSelectElement>('#sa-lgbtqIdentity select')!;
      await act(async () => { countries.value = 'United States, Canada'; Simulate.change(countries); });
      await act(async () => { citizen.value = 'no'; Simulate.change(citizen); });
      await act(async () => { identity.value = 'decline'; Simulate.change(identity); });
      await act(async () => Simulate.submit(host.querySelector('form')!));
      expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ workCountries: 'United States, Canada', usCitizen: 'no', lgbtqIdentity: 'decline', eeoOptIn: false }), 'test-user');
      expect(host.querySelector('#employment')!.textContent).toContain('United States, Canada');
      expect(host.querySelector('.voluntary-status')!.textContent).toContain('Off');
    } finally { await act(async () => root.unmount()); host.remove(); }
  });
  it('makes every voluntary question explicit, supports custom identities and saves multiple race or ethnicity selections', async () => {
    mocks.save.mockImplementation(async (answers) => ({ ...answers, updatedAt: 1 }));
    const { host, root } = await renderDashboard();
    try {
      await act(async () => (host.querySelector('[aria-label="Edit Equal Employment"]') as HTMLButtonElement).click());
      const eeo = ['gender', 'pronouns', 'transgenderStatus', 'sexualOrientation', 'lgbtqIdentity', 'raceEthnicity', 'hispanicLatino', 'veteranStatus', 'disabilityStatus'];
      expect(eeo.every((key) => Boolean(host.querySelector(`#sa-${key} .field-note`)))).toBe(true);
      for (const key of ['transgenderStatus', 'lgbtqIdentity', 'hispanicLatino', 'disabilityStatus']) {
        expect([...host.querySelectorAll(`#sa-${key} select option`)].map((option) => (option as HTMLOptionElement).value)).toEqual(['', 'yes', 'no', 'decline']);
      }
      expect(host.querySelector('#sa-sexualOrientation select')).toBeTruthy();
      expect(host.querySelector('#sa-veteranStatus select')).toBeTruthy();
      expect(host.querySelector('#sa-raceEthnicity input[type="checkbox"]')).toBeTruthy();

      const gender = host.querySelector<HTMLSelectElement>('#sa-gender select')!;
      await act(async () => { gender.value = CUSTOM_PREFERENCE_OPTION; Simulate.change(gender); });
      const customGender = host.querySelector<HTMLInputElement>('#sa-gender input[aria-label]')!;
      await act(async () => { customGender.value = 'Agender'; Simulate.change(customGender); });

      const selectRace = async (label: string) => {
        const row = [...host.querySelectorAll<HTMLLabelElement>('#sa-raceEthnicity .preference-choice')].find((item) => item.textContent?.includes(label))!;
        const checkbox = row.querySelector<HTMLInputElement>('input')!;
        await act(async () => { checkbox.checked = true; Simulate.change(checkbox); });
      };
      await selectRace('Asian');
      await selectRace('White');
      await selectRace('Another race or ethnicity');
      const customRace = host.querySelector<HTMLInputElement>('#sa-raceEthnicity input[aria-label]')!;
      await act(async () => { customRace.value = 'Indigenous'; Simulate.change(customRace); });
      await act(async () => Simulate.submit(host.querySelector('form')!));

      expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
        gender: 'custom:Agender',
        raceEthnicity: JSON.stringify(['Asian', 'White', 'custom:Indigenous']),
        eeoOptIn: false,
      }), 'test-user');
      expect(host.querySelector('#employment')!.textContent).toContain('Agender');
      expect(host.querySelector('#employment')!.textContent).toContain('Asian, White, Indigenous');
    } finally { await act(async () => root.unmount()); host.remove(); }
  });
  it('retains editor drafts when saving fails and prevents reversed work dates', async () => {
    mocks.loadProfile.mockResolvedValue(resumeProfileSchema.parse({ workExperience: [workExperienceSchema.parse({ id: 'role-1', jobTitle: 'Engineer', company: 'Example', startDate: '2024-06', endDate: '2024-08' })] }));
    const { host, root } = await renderDashboard();
    try {
      await act(async () => (host.querySelector('[aria-label="Edit Work Experience"]') as HTMLButtonElement).click());
      const date = host.querySelectorAll<HTMLInputElement>('input[type="month"]')[1];
      await act(async () => { date.value = '2024-01'; Simulate.change(date); });
      await act(async () => Simulate.submit(host.querySelector('form')!));
      expect(mocks.saveProfile).not.toHaveBeenCalled();
      expect(host.querySelector('[role="dialog"] [role="alert"]')!.textContent).toContain('End date must be on or after');
      await act(async () => { date.value = '2024-09'; Simulate.change(date); });
      mocks.saveProfile.mockRejectedValueOnce(new Error('Offline. Try again.'));
      await act(async () => Simulate.submit(host.querySelector('form')!));
      expect(date.value).toBe('2024-09');
      expect(host.querySelector('[role="dialog"] [role="alert"]')!.textContent).toContain('Offline');
      await act(async () => Simulate.submit(host.querySelector('form')!));
      expect(host.querySelector('[role="dialog"]')).toBeNull();
      expect(host.querySelector('#experience')!.textContent).toContain('2024-09');
    } finally { await act(async () => root.unmount()); host.remove(); }
  });
  it('cancels draft deletions and clears an end date when a role becomes current', async () => {
    mocks.loadProfile.mockResolvedValue(resumeProfileSchema.parse({ workExperience: [workExperienceSchema.parse({ id: 'role-1', company: 'Example', jobTitle: 'Engineer', startDate: '2024-01', endDate: '2024-06' })] }));
    const { host, root } = await renderDashboard();
    try {
      await act(async () => (host.querySelector('[aria-label="Edit Work Experience"]') as HTMLButtonElement).click());
      await act(async () => (host.querySelector('[aria-label="Remove work experience 1"]') as HTMLButtonElement).click());
      expect(host.querySelector('.experience-editor-entry')).toBeNull();
      await act(async () => [...host.querySelectorAll('button')].find((button) => button.textContent === 'Cancel')!.click());
      expect(host.querySelector('#experience')!.textContent).toContain('Example');
      expect(mocks.saveProfile).not.toHaveBeenCalled();
      await act(async () => (host.querySelector('[aria-label="Edit Work Experience"]') as HTMLButtonElement).click());
      await act(async () => (host.querySelector('.current-role-choice input') as HTMLInputElement).click());
      const endDate = host.querySelectorAll<HTMLInputElement>('input[type="month"]')[1];
      expect(endDate.disabled).toBe(true); expect(endDate.value).toBe('');
      await act(async () => Simulate.submit(host.querySelector('form')!));
      expect(mocks.saveProfile.mock.calls[0][0]).toMatchObject({ currentTitle: 'Engineer', currentCompany: 'Example', workExperience: [expect.objectContaining({ current: true, endDate: '' })] });
      expect(host.querySelector('#experience')!.textContent).toContain('Present');
    } finally { await act(async () => root.unmount()); host.remove(); }
  });
  it('adds and saves separate experience records without losing descriptions', async () => {
    mocks.loadProfile.mockResolvedValue(resumeProfileSchema.parse({ workExperience: ['Engineer at Northstar', 'Built the original platform.'] }));
    const { host, root } = await renderDashboard();
    try {
      await act(async () => (host.querySelector('[aria-label="Edit Work Experience"]') as HTMLButtonElement).click());
      const add = [...host.querySelectorAll('button')].find((button) => button.textContent === '＋ Add work experience')!;
      await act(async () => add.click());
      const roles = host.querySelectorAll('.experience-editor-entry');
      expect(roles).toHaveLength(2);
      const inputs = roles[1].querySelectorAll('input');
      await act(async () => { inputs[0].value = 'Research Assistant'; Simulate.change(inputs[0]); });
      await act(async () => { inputs[1].value = 'Example Lab'; Simulate.change(inputs[1]); });
      await act(async () => { inputs[2].value = 'Chicago'; Simulate.change(inputs[2]); });
      const type = roles[1].querySelector('select')!;
      await act(async () => { type.value = 'Internship'; Simulate.change(type); });
      const dates = roles[1].querySelectorAll<HTMLInputElement>('input[type="month"]');
      await act(async () => { dates[0].value = '2024-06'; Simulate.change(dates[0]); });
      await act(async () => { dates[1].value = '2024-08'; Simulate.change(dates[1]); });
      const bulletButton = [...roles[1].querySelectorAll('button')].find((button) => button.textContent === '＋ Bullet point')!;
      await act(async () => bulletButton.click());
      const bullet = roles[1].querySelector<HTMLTextAreaElement>('.description-bullet textarea')!;
      await act(async () => { bullet.value = 'Designed an experiment.'; Simulate.change(bullet); });
      await act(async () => Simulate.submit(host.querySelector('form')!));
      const saved = mocks.saveProfile.mock.calls[0][0];
      expect(saved.workExperience).toHaveLength(2);
      expect(saved.workExperience[0]).toMatchObject({ company: 'Northstar', description: ['Built the original platform.'] });
      expect(saved.workExperience[1]).toMatchObject({ jobTitle: 'Research Assistant', company: 'Example Lab', location: 'Chicago', jobType: 'Internship', startDate: '2024-06', endDate: '2024-08', description: ['Designed an experiment.'] });
      expect(host.querySelector('[role="dialog"]')).toBeNull();
      expect(host.querySelector('#experience')!.textContent).toContain('Designed an experiment.');
    } finally { await act(async () => root.unmount()); host.remove(); }
  });
  it('loads old profiles without guessing a combined answer, then saves the two requested answers', async () => {
    mocks.save.mockImplementation(async (answers) => ({ ...answers, updatedAt: 1 }));
    const { host, root } = await renderDashboard();
    try {
      await act(async () => { (host.querySelector('[aria-label="Edit Equal Employment"]') as HTMLButtonElement).click(); });
      const authorized = host.querySelector('#sa-workAuthorized select') as HTMLSelectElement;
      const combined = host.querySelector('#sa-sponsorshipNowOrFuture select') as HTMLSelectElement;
      expect(host.querySelector('#sa-workAuthorized')!.textContent).toContain('Are you authorized to work lawfully in the country for the position in which you are applying?');
      expect(host.querySelector('#sa-sponsorshipNowOrFuture')!.textContent).toContain('Will you now or in the future require the employer to commence (‘sponsor’) an immigration case in order to employ you?');
      expect(combined.value).toBe('');
      expect([...combined.options].map((option) => option.value)).toEqual(['', 'yes', 'no', 'unsure']);
      await act(async () => { authorized.value = 'yes'; Simulate.change(authorized); combined.value = 'yes'; Simulate.change(combined); });
      await act(async () => { Simulate.submit(host.querySelector('form')!); });
      expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ workAuthorized: 'yes', sponsorshipNowOrFuture: 'yes', requiresSponsorship: 'no', sponsorshipFuture: 'yes' }), 'test-user');
      expect(host.textContent).toContain('Standing answers saved.');
      expect(emptyPreferences().sponsorshipNowOrFuture).toBe('');
    } finally { await act(async () => root.unmount()); host.remove(); }
  });
});
