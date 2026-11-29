// @vitest-environment jsdom
import { env } from 'node:process';
import { expect, it, vi } from 'vitest';
import { initializeApp, deleteApp } from 'firebase/app';
import { initializeAppCheck, CustomProvider } from 'firebase/app-check';
import { AgentPlatformBackend, GoogleAIBackend, getAI, getGenerativeModel, InferenceMode } from 'firebase/ai';
import { responseSchema } from '../plannerModel';
import { runPlanner } from '../plannerGraph';
import { parseProposals } from '../planner';
import { emptyProfile } from '../profile';
import { emptyPreferences } from '../preferences';
import apexApplication from './fixtures/apex-application.html?raw';
import type { ApplicationScan } from '../applicationPage';

// Explicit opt-in: this test makes one billable request with fictional applicant data.
it.skipIf(env.APPLYAI_LIVE_AI !== '1')('returns a complete real Gemini plan for every inspected Apex question', async () => {
  document.body.innerHTML = apexApplication;
  let listener: (message: unknown, sender: unknown, respond: (scan: ApplicationScan) => void) => boolean;
  vi.stubGlobal('chrome', { runtime: { onMessage: { addListener: (fn: typeof listener) => { listener = fn; } } } });
  await import('../content');
  const scan = await new Promise<ApplicationScan>((resolve) => listener({ type: 'APPLYAI_SCAN_FIELDS' }, {}, resolve));
  expect(scan.fields).toHaveLength(15);
  const config = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY, projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID, authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  };
  const exchange = await fetch(`https://content-firebaseappcheck.googleapis.com/v1/projects/${config.projectId}/apps/${config.appId}:exchangeDebugToken`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey }, body: JSON.stringify({ debug_token: env.APPLYAI_LIVE_DEBUG_TOKEN }) });
  expect(exchange.status, 'The temporary live-test App Check registration must work').toBe(200);
  const attestation = await exchange.json() as { token: string };
  const app = initializeApp(config, 'applyai-live-plan-verification');
  initializeAppCheck(app, { provider: new CustomProvider({ getToken: async () => ({ token: attestation.token, expireTimeMillis: Date.now() + 300_000 }) }) });
  const model = getGenerativeModel(getAI(app, { backend: import.meta.env.VITE_FIREBASE_AI_BACKEND === 'agent-platform' ? new AgentPlatformBackend(import.meta.env.VITE_FIREBASE_AI_LOCATION || 'global') : new GoogleAIBackend() }), { mode: InferenceMode.ONLY_IN_CLOUD, inCloudParams: { model: import.meta.env.VITE_FIREBASE_AI_MODEL || 'gemini-3.5-flash-lite', generationConfig: { responseMimeType: 'application/json', responseSchema, maxOutputTokens: 32768 } } });
  let raw = '';
  const cloud = vi.fn(async (prompt: string) => {
    const data = JSON.parse(prompt.split('DATA:\n')[1]);
    expect(data.fields).toHaveLength(15);
    expect(data.targetIds).toEqual(scan.fields.map((field) => field.id));
    expect(data.job.description).toBe(scan.description);
    expect(data.resumeText).toContain('FINAL RESUME FACT');
    const result = await model.generateContent(prompt);
    raw = result.response.text();
    return raw;
  });
  try {
    const result = await runPlanner({ fields: scan.fields, job: scan, allowCloud: true, draftsAllowed: true,
      resumeText: 'Fictional test applicant: Jordan Lee. Preferred first name: Jordan. Computer science student graduating May 2028. Built Python automated test systems and TypeScript dashboards. Current employer: Example Labs. GitHub: https://github.com/jordan-fixture. FINAL RESUME FACT',
      profile: { ...emptyProfile(), fullName: 'Jordan Lee', email: 'jordan@example.test', phone: '+13125550123', city: 'Chicago', state: 'Illinois', country: 'United States', currentCompany: 'Example Labs', linkedin: 'https://linkedin.com/in/jordan-fixture', skills: ['Python', 'TypeScript'], projects: ['Built Python automated test systems.'] },
      preferences: { ...emptyPreferences(), eeoOptIn: true, gender: 'Male', raceEthnicity: 'Asian', veteranStatus: 'I am not a protected veteran', exportControlEligible: 'no' },
    }, { prepareDevice: async () => false, device: vi.fn(), cloud });
    expect(cloud).toHaveBeenCalledOnce();
    const proposals = parseProposals(raw);
    expect(proposals).toHaveLength(scan.fields.length);
    expect(new Set(proposals.map((answer) => answer.fieldId))).toEqual(new Set(scan.fields.map((field) => field.id)));
    expect(result.warnings).toEqual([]);
    expect(result.entries.filter((entry) => entry.status !== 'manual').map((entry) => ({ question: scan.fields.find((field) => field.id === entry.fieldId)?.label, value: entry.value, reason: entry.reason }))).toEqual(expect.arrayContaining([expect.objectContaining({ question: 'Gender', value: 'Male' }), expect.objectContaining({ question: 'Race', value: 'Asian (Not Hispanic or Latino)' }), expect.objectContaining({ question: 'Veteran Status', value: 'I am not a protected veteran' })]));
    expect(result.entries.filter((entry) => entry.status !== 'manual' && !entry.value).map((entry) => ({ label: scan.fields.find((field) => field.id === entry.fieldId)?.label, reason: entry.reason }))).toEqual([]);
    expect(result.coverage).toEqual({ sent: 15, returned: 15 });
    // Reproduce the site's selection handlers in the local fixture, without submitting to an employer.
    const location = document.querySelector<HTMLInputElement>('[role="combobox"]')!;
    location.addEventListener('input', () => {
      const list = document.createElement('div'); list.setAttribute('role', 'listbox');
      const option = document.createElement('div'); option.setAttribute('role', 'option'); option.textContent = 'Chicago, Illinois, United States';
      option.addEventListener('click', () => { location.value = option.textContent!; location.setAttribute('aria-expanded', 'false'); list.remove(); });
      list.append(option); document.body.append(list); location.setAttribute('aria-expanded', 'true');
    });
    const buttons = [...document.querySelectorAll<HTMLElement>('.ashby-application-form-input-yesno button')];
    buttons.forEach((button) => button.addEventListener('click', () => buttons.forEach((peer) => peer.setAttribute('aria-pressed', String(peer === button)))));
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    const values = Object.fromEntries(result.entries.filter((entry) => entry.value).map((entry) => [entry.fieldId, entry.value]));
    const filled = await new Promise((resolve) => listener({ type: 'APPLYAI_FILL_FIELDS', values }, {}, resolve));
    expect(filled).toMatchObject({ filled: 13, failed: [] });
    expect([...document.querySelectorAll<HTMLInputElement>('input[type="radio"]:checked')].map((radio) => radio.labels?.[0].textContent)).toEqual(['Male', 'Asian (Not Hispanic or Latino)', 'I am not a protected veteran']);
    expect(buttons.find((button) => button.getAttribute('aria-pressed') === 'true')?.textContent).toBe('No');
    console.info(`Live Gemini verification: ${scan.fields.length} questions sent, ${proposals.length} results received, ${result.entries.filter((entry) => entry.value).length} answers, ${result.entries.filter((entry) => entry.status === 'manual').length} manual uploads/cover letters.`);
  } finally { await deleteApp(app); vi.unstubAllGlobals(); }
}, 120_000);
