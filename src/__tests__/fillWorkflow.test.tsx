// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://jobs.ashbyhq.com/apex-technology-inc/692bb497-59ba-44df-bacf-fffd2f7c6344/application?jr_id=test"}
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createPortal, flushSync } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../auth';
import { emptyProfile, workExperienceSchema } from '../profile';
import { emptyPreferences } from '../preferences';
import { SidePanel } from '../SidePanel';

const modelWork = vi.hoisted(() => ({ current: null as Promise<unknown> | null, fill: null as Promise<unknown> | null, prepare: vi.fn(), device: vi.fn(), cloud: vi.fn(), submit: vi.fn(), save: vi.fn(), appCheck: false, sharing: true, notionQuestions: false, conditionalRace: false, resume: false }));
const pronounsQuestion = 'What pronouns would you like our team to use when addressing you?';
const anchorQuestion = 'We work from our offices on Mondays, Tuesdays, and Thursdays (Anchor Days). If you need an accommodation, we’ll partner with you and explore reasonable options consistent with applicable law. Are you able to commit to working from one of our offices on Anchor Days each week?';

vi.mock('../api', () => ({ apiOrigin: 'https://api.example.com' }));
vi.mock('../resumeVersions', () => ({ loadResumeLibrary: async () => ({ versions: [], defaultId: '' }) }));
vi.mock('../data', () => ({
  loadProfile: async () => ({ ...emptyProfile(), resumePath: modelWork.resume ? 'resumes/fixture-user/resume.pdf' : '', updatedAt: 1, fullName: 'Riley Example', email: 'riley@example.test', phone: '+15550101234', postalCode: '60601', linkedin: 'https://linkedin.com/in/riley-example', skills: ['TypeScript'], workExperience: modelWork.notionQuestions ? [workExperienceSchema.parse({ id: 'founder', jobType: 'Full-time', jobTitle: 'Founder', current: true })] : [] }),
  loadPreferences: async () => ({ ...emptyPreferences(), requiredOfficeAttendance: 'yes', willingToRelocateUS: 'yes', eeoOptIn: modelWork.sharing, raceEthnicity: 'Asian', pronouns: 'He/Him', gender: 'Male', veteranStatus: 'I am not a veteran', remotePreference: 'hybrid' }), listApplications: async () => [], getResumeAttachment: vi.fn(), saveApplication: modelWork.save, updateApplication: vi.fn(),
}));
vi.mock('../auth', () => ({
  apiRequest: (path: string, _method: string, body: { questions: { id: string; label: string; options: string[] }[]; job: unknown; share_sensitive: boolean }) => {
    if (path !== 'applications/analyze') return Promise.resolve();
    const generate = modelWork.appCheck ? modelWork.cloud : modelWork.device;
    const data = { fields: body.questions, job: body.job, targetIds: body.questions.map(({ id }) => id), profile: { fullName: 'Riley Example' }, preferences: { pronouns: body.share_sensitive } };
    const work = Promise.resolve(generate('DATA:\n' + JSON.stringify(data))).then((raw) => ({
      session_id: 'fixture-plan', revision: 1, result: { notes: [], answers: JSON.parse(raw).answers.map((answer: { fieldId: string; draft: string; keys: string[]; reason: string }) => ({
        field_id: answer.fieldId, value: answer.draft?.startsWith('[') ? JSON.parse(answer.draft) : answer.draft || null, fact_ids: answer.keys, reason: answer.reason,
      })) },
    }));
    modelWork.current = work;
    return work;
  },
}));
vi.mock('../applicationExtraction', async (original) => {
  const actual = await original<typeof import('../applicationExtraction')>();
  return { ...actual, extractApplication: (scan: Parameters<typeof actual.extractApplication>[0], allow: boolean, progress: (text: string) => void) => actual.extractApplication(scan, allow, progress, async (prompt) => {
    const data = prompt as { text: string; candidates: { sourceId: string; label: string }[] };
    return { company: '', role: '', description: data.text.includes('fixture job context') ? 'Build test and automation tools using TypeScript. This is fixture job context.' : '', fields: data.candidates.map((candidate: any) => ({ sourceIds: [candidate.sourceId], label: candidate.label, required: candidate.required, description: '' })) };
  }) };
});

const roots: Root[] = [];

beforeEach(() => {
  vi.clearAllMocks(); vi.resetModules(); modelWork.current = null; modelWork.fill = null; modelWork.appCheck = false; modelWork.sharing = true; modelWork.notionQuestions = false; modelWork.conditionalRace = false; modelWork.resume = false;
  modelWork.prepare.mockResolvedValue(true);
  modelWork.device.mockImplementation(async (prompt: string) => {
    const data = JSON.parse(prompt.split('DATA:\n')[1].split('\nRETRY:')[0]);
    const answers: Record<string, [string, string]> = {
      'Full name': ['Riley Example', 'profile.fullName'], 'First name': ['Riley', 'profile.fullName'], 'Last name': ['Example', 'profile.fullName'],
      Email: ['riley@example.test', 'profile.email'], Phone: ['+15550101234', 'profile.phone'], 'Zip code': ['60601', 'profile.postalCode'], 'Please identify your race': ['Asian', 'preferences.raceEthnicity'],
      LinkedIn: ['https://linkedin.com/in/riley-example', 'profile.linkedin'], Gender: ['Man', 'preferences.gender'], 'Veteran status': ['I am not a veteran', 'preferences.veteranStatus'],
      'Preferred work arrangement': ['Hybrid', 'preferences.remotePreference'], 'Networking profile': ['https://linkedin.com/in/riley-example', 'profile.linkedin'], 'Mail routing code': ['60601', 'profile.postalCode'],
      [anchorQuestion]: ['Yes', 'preferences.requiredOfficeAttendance'],
    };
    if (data.preferences.pronouns) answers[pronounsQuestion] = ['He/Him', 'preferences.pronouns'];
    return JSON.stringify({ answers: data.fields.map((field: any) => {
      const answer = answers[field.label];
      return { fieldId: field.id, kind: answer ? 'answer' : 'unknown', keys: answer ? [answer[1]] : [], draft: answer?.[0] ?? '', option: field.options.includes(answer?.[0]) ? answer[0] : '', reason: answer ? 'Supported by context.' : 'Please describe your interest.' };
    }) });
  });
  modelWork.cloud.mockImplementation(modelWork.device.getMockImplementation()!);
});

function ControlledChoices() {
  const [open, setOpen] = useState(false);
  const [gender, setGender] = useState('');
  const [veteran, setVeteran] = useState('');
  const [arrangement, setArrangement] = useState('');
  return <>
    <div className="ashby-application-form-field-entry"><label className="ashby-application-form-question-title">Gender</label><button type="button" role="combobox" aria-expanded={open} aria-controls={open ? 'gender-popup' : undefined} onMouseDown={(event) => { event.preventDefault(); flushSync(() => setOpen((current) => !current)); }}>{gender || 'Choose gender'}</button></div>
    {open && createPortal(<div role="listbox" id="gender-popup">{['Man', 'Woman'].map((option) => <div key={option} role="option" onMouseDown={(event) => { event.preventDefault(); flushSync(() => { setGender(option); setOpen(false); }); }}>{option}</div>)}</div>, document.body)}
    <label htmlFor="veteran">Veteran status</label><select id="veteran" required value={veteran} onChange={(event) => setVeteran(event.target.value)}><option value="">Choose</option><option value="none">I am not a veteran</option><option value="veteran">I am a veteran</option></select>
    <div role="radiogroup" aria-label="Preferred work arrangement">{['Remote', 'Hybrid'].map((option) => <span key={option}><button type="button" role="radio" data-state={arrangement === option ? 'checked' : 'unchecked'} onMouseDown={() => flushSync(() => setArrangement(option))}>{option}</button><input type="hidden" value={arrangement === option ? 'true' : 'false'} /></span>)}</div>
    <output aria-label="Accepted choice values">{JSON.stringify({ gender, veteran, arrangement })}</output>
  </>;
}

function ControlledStandingChoices() {
  const [anchor, setAnchor] = useState('');
  return <>
    <fieldset><legend>{pronounsQuestion}</legend>{['He/Him', 'She/Her', 'They/Them', 'Prefer not to say'].map((value) => <label key={value}><input type="radio" required name="pronouns" value={value} />{value}</label>)}</fieldset>
    <div className="ashby-application-form-field-entry"><label className="ashby-application-form-question-title">{anchorQuestion}</label><div className="ashby-application-form-input-yesno">{['Yes', 'No'].map((value) => <button type="button" key={value} aria-pressed={anchor === value} onClick={() => setAnchor(value)}>{value}</button>)}</div></div>
  </>;
}

function ControlledApplication({ withAiQuestions = false, withStandingQuestions = false }: { withAiQuestions?: boolean; withStandingQuestions?: boolean }) {
  const [values, setValues] = useState<Record<string, string>>({});
  return <form onSubmit={(event) => { event.preventDefault(); modelWork.submit(); }}>
    <div data-job-description>Build test and automation tools using TypeScript. This is fixture job context.</div>
    {[['Full name', 'text'], ['First name', 'text'], ['Last name', 'text'], ['Email', 'email'], ['Phone', 'tel'], ['Zip code', 'text'], ['LinkedIn', 'url']].map(([label, type]) => <div className="ashby-application-form-field-entry" key={label}><label className="ashby-application-form-question-title" htmlFor={label}>{label}</label><input id={label} type={type} required value={values[label] ?? ''} onChange={(event) => setValues((current) => ({ ...current, [label]: event.target.value }))} /></div>)}
    <label htmlFor="essay">Why are you interested?</label><textarea id="essay" required value={values.essay ?? ''} onChange={(event) => setValues((current) => ({ ...current, essay: event.target.value }))} />
    {withAiQuestions && ['Networking profile', 'Mail routing code'].map((label) => <label key={label}>{label}<input required value={values[label] ?? ''} onChange={(event) => setValues((current) => ({ ...current, [label]: event.target.value }))} /></label>)}
    <button type="submit">Submit application</button>
    <output aria-label="Accepted application values">{JSON.stringify(values)}</output>
    <ControlledChoices />
    {modelWork.resume && <div role="group" aria-label="Resume/CV"><label>Attach<input id="resume" type="file" /></label></div>}
    {modelWork.conditionalRace && values.Phone && <><label htmlFor="race">Please identify your race</label><select id="race" value={values.race ?? ''} onChange={(event) => setValues((current) => ({ ...current, race: event.target.value }))}><option value="">Select...</option><option value="asian">Asian</option><option value="white">White</option></select></>}
    {withStandingQuestions && <ControlledStandingChoices />}
    {modelWork.notionQuestions && <>
      <fieldset className="ashby-application-form-input-checkbox-group" aria-required="true"><legend>What type of internship are you interested in?</legend>{['iOS', 'Android'].map((track) => <label key={track}><input type="checkbox" />{track}</label>)}</fieldset>
      <fieldset className="ashby-application-form-input-checkbox-group" aria-required="true"><legend>Please indicate all of the locations that you would be interested in relocating to for this position.</legend>{['New York, NY', 'San Francisco, CA'].map((city) => <label key={city}><input type="checkbox" />{city}</label>)}</fieldset>
      <fieldset><legend>How many prior internships have you had?</legend>{['0', '1', '2', '3+'].map((count) => <label key={count}><input type="radio" name="internship-count" value={count} />{count}</label>)}</fieldset>
    </>}
  </form>;
}
afterEach(async () => {
  await act(async () => { roots.splice(0).forEach((root) => root.unmount()); });
  document.body.innerHTML = ''; vi.unstubAllGlobals();
  delete (globalThis as any).__applyAiPageListenerInstalled;
});

async function mountWorkflow(withAiQuestions = false, withStandingQuestions = false) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const job = document.createElement('div'); const panel = document.createElement('div');
  document.body.append(job, panel);
  const jobRoot = createRoot(job); const panelRoot = createRoot(panel); roots.push(jobRoot, panelRoot);
  const listeners: ((message: unknown, sender: any, respond: (value: unknown) => void) => boolean)[] = [];
  const messages: unknown[] = [];
  const session = new Map<string, unknown>();
  let tabUrl = location.href;
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  vi.stubGlobal('chrome', {
    action: { onClicked: { addListener: vi.fn() } },
    runtime: {
      sendMessage: async (message: unknown) => new Promise((resolve) => {
        for (const listener of listeners.slice(1)) {
          if (listener(message, { url: tabUrl, frameId: 0, tab: { id: 1, url: tabUrl } }, resolve)) return;
        }
        resolve(undefined);
      }),
      onMessage: { addListener: (value: typeof listeners[number]) => { listeners.push(value); }, removeListener: (value: typeof listeners[number]) => { const index = listeners.indexOf(value); if (index >= 0) listeners.splice(index, 1); } },
    },
    tabs: { query: async () => [{ id: 1, url: tabUrl }], get: async () => ({ id: 1, url: tabUrl }), sendMessage: async (_tab: number, message: unknown) => {
      messages.push(message); panel.hidden = true;
      const response = new Promise((resolve) => listeners[0](message, {}, resolve));
      const messageType = (message as { type: string }).type;
      if (messageType === 'APPLYAI_FILL_FIELDS' || messageType === 'APPLYAI_FILL_FIELD') modelWork.fill = response;
      try { return await response; }
      finally { panel.hidden = false; }
    } },
    scripting: { executeScript: async () => [{ frameId: 0 }] }, permissions: { contains: async () => true },
    storage: { session: { get: async (key: string | null) => key === null ? Object.fromEntries(session) : { [key]: session.get(key) }, set: async (data: Record<string, unknown>) => { for (const [key, value] of Object.entries(data)) session.set(key, value); }, remove: async (key: string) => { session.delete(key); } } },
  });
  await import('../content');
  await act(async () => { jobRoot.render(<ControlledApplication withAiQuestions={withAiQuestions} withStandingQuestions={withStandingQuestions} />); panelRoot.render(<SidePanel user={{ uid: 'fixture-user' } as User} onLogout={async () => {}} />); });
  return { job, panel, messages, session, navigate: (url: string) => { tabUrl = url; } };
}

describe('complete contact autofill integration', () => {
  it('records manual edits and both version names after the submitted form navigates away', async () => {
    modelWork.save.mockImplementationOnce(async (_uid, input) => ({ ...input, id: 'saved' }));
    const { job, panel, navigate, session } = await mountWorkflow();
    await import('../background');
    const byLabel = (label: string) => [...panel.querySelectorAll('button')].find((button) => button.textContent === label)!;
    await act(async () => byLabel('Autofill').click());
    await vi.waitFor(async () => {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
      expect(panel.textContent).toContain('Autofilled');
    }, { timeout: 6000 });
    const { recordApplicationDocument } = await import('../resumeWorkspace');
    const target = { uid: 'fixture-user', tabId: 1, url: location.href };
    const resume = { id: 'resume-id', name: 'Engineering resume', pdfPath: 'resume.pdf' };
    const letter = { id: 'letter-id', name: 'Engineering letter', pdfPath: 'letter.pdf' };
    await recordApplicationDocument(target, 'resume', resume, true);
    await recordApplicationDocument(target, 'cover_letter', letter, true);
    job.querySelector<HTMLTextAreaElement>('#essay')!.value = 'A personal answer entered after Autofill.';
    await act(async () => job.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect([...session.keys()]).toContain('applyAiSubmittedAnswers:fixture-user:1:0');
    navigate(new URL('/thanks', location.href).href);
    await act(async () => byLabel('I submitted this application').click());
    expect(modelWork.save).toHaveBeenCalledExactlyOnceWith('fixture-user', expect.objectContaining({
      url: location.href,
      status: 'submitted',
      details: {
        questions: expect.arrayContaining([expect.objectContaining({ question: 'Why are you interested?', answer: 'A personal answer entered after Autofill.' })]),
        resume_version: { id: resume.id, name: resume.name },
        cover_letter_version: { id: letter.id, name: letter.name },
      },
    }));
  });

  it('attaches the saved dashboard PDF to an upload whose button label is Attach', async () => {
    modelWork.resume = true;
    const { getResumeAttachment } = await import('../data');
    vi.mocked(getResumeAttachment).mockResolvedValue({ data: btoa('%PDF-fixture'), name: 'dashboard-resume.pdf' });
    vi.stubGlobal('DataTransfer', class { files: File[] = []; items = { add: (file: File) => this.files.push(file) }; });
    const { job, panel } = await mountWorkflow();
    const upload = job.querySelector<HTMLInputElement>('#resume')!;
    let attached: File[] = [];
    Object.defineProperty(upload, 'files', { configurable: true, get: () => attached });
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')!;
    Object.defineProperty(HTMLInputElement.prototype, 'files', { configurable: true, get: descriptor.get, set: (files: File[]) => { attached = files; } });
    try {
      await act(async () => [...panel.querySelectorAll('button')].find((button) => button.classList.contains('scan-button'))!.click());
      await vi.waitFor(async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); }); expect(panel.textContent).toContain('Autofilled'); }, { timeout: 7000, interval: 100 });
      expect(getResumeAttachment).toHaveBeenCalledWith('resumes/fixture-user/resume.pdf');
      expect(upload.files?.[0]?.name).toBe('dashboard-resume.pdf');
      expect(modelWork.submit).not.toHaveBeenCalled();
    } finally { Object.defineProperty(HTMLInputElement.prototype, 'files', descriptor); }
  }, 10000);
  it('answers a newly revealed race question in the same Autofill action', async () => {
    modelWork.conditionalRace = true;
    const { job, panel } = await mountWorkflow();
    expect(job.querySelector('#race')).toBeNull();
    await act(async () => [...panel.querySelectorAll('button')].find((button) => button.classList.contains('scan-button'))!.click());
    await vi.waitFor(async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); }); expect(panel.textContent).toContain('Autofilled'); expect(job.querySelector<HTMLSelectElement>('#race')?.value).toBe('asian'); }, { timeout: 12000, interval: 100 });
    expect(modelWork.device.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(modelWork.submit).not.toHaveBeenCalled();
  }, 15000);
  it('fills the three reported Notion questions together from one complete answer plan', async () => {
    modelWork.notionQuestions = true;
    const original = modelWork.device.getMockImplementation()!;
    modelWork.device.mockImplementation(async (prompt: string) => {
      const data = JSON.parse(prompt.split('DATA:\n')[1].split('\nRETRY:')[0]);
      const result = JSON.parse(await original(prompt));
      const groups = data.fields.filter((field: any) => field.kind === 'multi_choice');
      if (groups.length) expect(groups.map((field: any) => field.options)).toEqual(expect.arrayContaining([['iOS', 'Android'], ['New York, NY', 'San Francisco, CA']]));
      for (const field of groups) Object.assign(result.answers.find((answer: any) => answer.fieldId === field.id), { kind: 'answer', keys: field.label.startsWith('What type') ? ['job.description', 'profile.skills'] : ['preferences.willingToRelocateUS'], draft: JSON.stringify(field.options), option: '', relocationCountry: field.label.startsWith('What type') ? '' : 'US' });
      return JSON.stringify(result);
    });
    const { job, panel } = await mountWorkflow();
    await act(async () => [...panel.querySelectorAll('button')].find((button) => button.classList.contains('scan-button'))!.click());
    await vi.waitFor(async () => {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
      expect(job.querySelector<HTMLInputElement>('input[name="internship-count"]:checked')?.value).toBe('0');
      expect([...job.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].every((box) => box.checked)).toBe(true);
    }, { timeout: 5000 });
    expect(job.querySelector<HTMLInputElement>('input[name="internship-count"]:checked')!.value).toBe('0');
    expect(modelWork.device).toHaveBeenCalled();
    expect(modelWork.submit).not.toHaveBeenCalled();
  });
  it('reports a page-highlighting problem separately after successful filling', async () => {
    const { job, panel } = await mountWorkflow();
    const sendMessage = chrome.tabs.sendMessage;
    chrome.tabs.sendMessage = (async (...args: Parameters<typeof chrome.tabs.sendMessage>) => {
      if ((args[1] as { type: string }).type === 'APPLYAI_MARK_UNANSWERED') return { marked: false };
      return sendMessage(...args);
    }) as typeof chrome.tabs.sendMessage;
    await act(async () => [...panel.querySelectorAll('button')].find((button) => button.classList.contains('scan-button'))!.click());
    await vi.waitFor(async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); }); expect(panel.textContent).toContain('page highlighting was unavailable'); }, { timeout: 5000 });
    expect(job.querySelector<HTMLInputElement>('input[type="email"]')!.value).toBe('riley@example.test');
    expect(panel.textContent).toContain('Autofilled 10 fields');
    expect(panel.textContent).not.toContain('Some fields could not be completed automatically');
  });

  it('fills the exact Notion pronouns and Anchor Days controls in one click when supported by shared facts', async () => {
    const { job, panel } = await mountWorkflow(false, true);
    await act(async () => [...panel.querySelectorAll('button')].find((button) => button.classList.contains('scan-button'))!.click());
    await vi.waitFor(async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); }); expect(panel.textContent).toContain('Autofilled 12 fields'); }, { timeout: 5000 });
    expect(job.querySelector<HTMLInputElement>('input[name="pronouns"]:checked')!.value).toBe('He/Him');
    expect(job.querySelector('button[aria-pressed="true"]')!.textContent).toBe('Yes');
    expect(panel.querySelector('[aria-label="Questions needing attention"]')!.textContent).not.toContain(pronounsQuestion);
    expect(modelWork.device).toHaveBeenCalled();
  });

  it('explains withheld pronouns without claiming that the radio fill failed', async () => {
    modelWork.sharing = false;
    const { job, panel } = await mountWorkflow(false, true);
    await act(async () => [...panel.querySelectorAll('button')].find((button) => button.classList.contains('scan-button'))!.click());
    await vi.waitFor(async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); }); expect(panel.textContent).toContain('Autofilled'); }, { timeout: 5000 });
    expect(job.querySelector('input[name="pronouns"]:checked')).toBeNull();
    expect(panel.textContent).not.toContain('Some fields could not be completed automatically');
    expect(modelWork.device).toHaveBeenCalled();
  });

  it('scans every question, makes one cloud generation, fills, and submits only on the separate click', async () => {
    modelWork.appCheck = true; modelWork.prepare.mockResolvedValue(false);
    const answerBatch = modelWork.cloud.getMockImplementation()!;
    modelWork.cloud.mockImplementation(async (prompt: string) => {
      const data = JSON.parse(prompt.split('DATA:\n')[1].split('\nRETRY:')[0]);
      const batch = JSON.parse(await answerBatch(prompt));
      const essay = batch.answers.find((answer: any) => data.fields.find((field: any) => field.id === answer.fieldId).label === 'Why are you interested?');
      Object.assign(essay, { kind: 'answer', keys: ['profile.skills'], draft: 'My TypeScript skills align with the role.' });
      return JSON.stringify(batch);
    });
    const { job, panel, messages, session } = await mountWorkflow(true);
    await act(async () => [...panel.querySelectorAll('button')].find((button) => button.classList.contains('scan-button'))!.click());
    await act(async () => { await vi.waitFor(() => expect(modelWork.current, panel.textContent ?? '').toBeTruthy(), { timeout: 5000 }); await modelWork.current; });
    expect(modelWork.device).not.toHaveBeenCalled(); expect(modelWork.cloud).toHaveBeenCalledOnce();
    const cloudData = JSON.parse(modelWork.cloud.mock.calls[0][0].split('DATA:\n')[1]);
    expect(cloudData.targetIds).toEqual(cloudData.fields.map((field: any) => field.id));
    expect(cloudData.fields).toHaveLength(13);
    expect(cloudData.profile.fullName).toBe('Riley Example');
    expect(cloudData.job.description).toContain('fixture job context');
    await vi.waitFor(async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); }); expect(panel.textContent).toContain('Autofilled 13 fields'); }, { timeout: 5000 });
    expect(panel.querySelector('[role="alert"]')).toBeNull();
    expect(panel.textContent).not.toContain('Review answers');
    const submit = [...panel.querySelectorAll('button')].find((button) => button.textContent === 'Submit application')!;
    await act(async () => { await modelWork.fill; });
    expect(modelWork.submit).not.toHaveBeenCalled();
    expect(submit.disabled, panel.textContent ?? '').toBe(false);
    expect(job.querySelector('textarea')!.value).toBe('My TypeScript skills align with the role.');
    await act(async () => submit.click());
    await act(async () => { await vi.waitFor(() => expect(modelWork.submit, panel.textContent ?? '').toHaveBeenCalledOnce(), { timeout: 5000 }); });
    expect(modelWork.submit).toHaveBeenCalledOnce();
    expect(messages.filter((message: any) => message.type === 'APPLYAI_SUBMIT_APPLICATION')).toHaveLength(1);
    expect(panel.textContent).toContain('Submission requested');
    expect(submit.disabled).toBe(true);
    expect((session.get('applyAiWorkspace:fixture-user') as any).submissionRequested).toBe(true);
    expect(modelWork.device).not.toHaveBeenCalled(); expect(modelWork.cloud).toHaveBeenCalledOnce();
  }, 10000);

  it('fills the complete AI plan through real controlled inputs while reporting a missing required essay', async () => {
    const { job, panel, messages } = await mountWorkflow();
    const scan = [...panel.querySelectorAll('button')].find((button) => button.classList.contains('scan-button'))!;
    await act(async () => scan.click());
    await act(async () => { await vi.waitFor(() => expect(modelWork.current, panel.textContent ?? '').toBeTruthy(), { timeout: 5000 }); await modelWork.current; });
    await act(async () => { await vi.waitFor(() => expect(modelWork.fill).toBeTruthy(), { timeout: 5000 }); expect(await modelWork.fill).toMatchObject({ filled: 1, failed: [] }); });
    await vi.waitFor(async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); }); expect(panel.textContent).toContain('Autofilled 10 fields'); }, { timeout: 5000 });
    const accepted = JSON.parse(job.querySelector('output')!.textContent!);
    expect(accepted).toMatchObject({ 'Full name': 'Riley Example', 'First name': 'Riley', 'Last name': 'Example', Email: 'riley@example.test', Phone: '+15550101234', 'Zip code': '60601', LinkedIn: 'https://linkedin.com/in/riley-example' });
    expect(job.querySelector('textarea')!.value).toBe('');
    expect(JSON.parse(job.querySelector('output[aria-label="Accepted choice values"]')!.textContent!)).toEqual({ gender: 'Man', veteran: 'none', arrangement: 'Hybrid' });
    expect(job.querySelectorAll('[data-applyai-unanswered-note]')).toHaveLength(0);
    expect(panel.querySelector('[aria-label="Questions needing attention"]')!.textContent).toContain('Why are you interested?');
    expect(panel.textContent).toContain('1 unresolved question');
    expect(messages.filter((message: any) => message.type === 'APPLYAI_FILL_FIELD')).toHaveLength(10);
    expect(modelWork.submit).not.toHaveBeenCalled();
  });


});
