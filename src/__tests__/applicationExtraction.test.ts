import { expect, it, vi } from 'vitest';
vi.mock('../firebase', () => ({ getFirebaseAI: vi.fn(), getFirebaseServices: vi.fn(), firebaseAppCheckReady: true }));
import { extractApplication, needsExtraction, normalizeExtraction } from '../applicationExtraction';
import type { ApplicationScan } from '../applicationPage';
const raw = (id: string, label: string, type = 'text') => ({ id, label, type, required: false, options: [], selector: `[data-applyai-field="${id}"]`, context: label });
it('keeps valid extracted questions and restores browser controls for invalid or missing references', () => {
  const capture = { frameId: 0, text: 'Apply', fields: [
    raw('upload', 'Attach', 'file'), raw('email', 'Email', 'email'), raw('phone', 'Phone', 'tel'), raw('linkedin', 'LinkedIn', 'url'),
  ] };
  const result = { company: '', role: '', description: '', fields: [
    { sourceIds: ['upload'], label: 'Resume/CV', required: true, description: '' },
    { sourceIds: ['email', 'invented'], label: 'Email group', required: true, description: '' },
    { sourceIds: ['phone'], label: 'Mobile', required: true, description: '' },
    { sourceIds: ['phone'], label: 'Other phone', required: true, description: '' },
  ] };
  expect(normalizeExtraction(capture, result)).toMatchObject([
    { id: 'upload', label: 'Resume/CV', type: 'file', sourceIds: ['upload'], required: true },
    { id: 'email', label: 'Email', type: 'email', sourceIds: ['email'], required: false },
    { id: 'phone', label: 'Phone', type: 'tel', sourceIds: ['phone'], required: false },
    { id: 'linkedin', label: 'LinkedIn', type: 'url', sourceIds: ['linkedin'], required: false },
  ]);
});
it('merges option controls while keeping the actual choices and input references', () => {
  const capture = { frameId: 2, text: 'Internship tracks', fields: [raw('ios', 'iOS', 'checkbox'), raw('android', 'Android', 'checkbox')] };
  expect(normalizeExtraction(capture, { company: '', role: '', description: '', fields: [{ sourceIds: ['ios', 'android'], label: 'What type of internship?', description: '', required: true }] })[0]).toMatchObject({ type: 'checkbox-group', options: ['iOS', 'Android'], sourceIds: ['ios', 'android'] });
});
it('separates incompatible AI groups without losing the JD, controls, or other extracted labels', async () => {
  const country = { ...raw('country', 'Country', 'select'), options: ['United States', 'Canada'], currentValue: 'United States' };
  const phone = { ...raw('phone', 'Phone', 'tel'), required: true };
  const fields = [country, phone, raw('first', 'First Name'), raw('last', 'Last Name'), raw('upload', 'Attach', 'file')];
  const normalized = normalizeExtraction({ frameId: 0, text: 'Full JD', fields }, { company: 'Example', role: 'Engineer', description: 'Full JD', fields: [
    { sourceIds: ['country', 'phone'], label: 'Phone number', description: 'Combined phone', required: true },
    { sourceIds: ['first', 'last'], label: 'Full Name', description: '', required: true },
    { sourceIds: ['upload'], label: 'Resume/CV', description: '', required: true },
  ] });
  expect(normalized.map(({ label }) => label)).toEqual(['Country', 'Phone', 'First Name', 'Last Name', 'Resume/CV']);
  expect(normalized[0]).toMatchObject({ id: 'country', sourceIds: ['country'], options: country.options, currentValue: 'United States', required: false, selector: country.selector });
  expect(normalized[1]).toMatchObject({ type: 'tel', sourceIds: ['phone'], required: true });
  expect(normalized[2]).toMatchObject({ sourceIds: ['first'], required: false });
  expect(normalized[4]).toMatchObject({ sourceIds: ['upload'], type: 'file', label: 'Resume/CV' });

  const scan: ApplicationScan = { fields, url: 'https://example.com/apply', title: 'Job', platform: 'standard', company: '', role: '', captures: [{ frameId: 0, text: 'Full JD', fields }] };
  const generate = vi.fn(async (prompt: string) => {
    const data = JSON.parse(prompt.split('DATA:\n')[1]);
    expect(data.candidates.map((candidate: any) => candidate.sourceId)).toEqual(['upload']);
    return { company: 'Example', role: 'Engineer', description: 'Full JD', fields: [{ sourceIds: ['upload'], label: 'Resume/CV', description: '', required: true }] };
  });
  const result = await extractApplication(scan, true, vi.fn(), generate);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(result.description).toBe('Full JD');
  expect(result.fields.map(({ label }) => label)).toEqual(['Country', 'Phone', 'First Name', 'Last Name', 'Resume/CV']);
});

it('judges extraction by the whole control and skips AI when fields and JD are already clear', async () => {
  const fields = [
    raw('email', 'Email', 'email'),
    raw('phone', 'Phone', 'tel'),
    raw('ios', 'iOS', 'checkbox'),
    raw('android', 'Android', 'checkbox'),
    raw('upload', 'Attach', 'file'),
    raw('weak', 'cards[0].field', 'text'),
  ];
  expect(fields.map((item) => needsExtraction(item, fields))).toEqual([false, false, true, true, true, true]);

  const cleanFields = [raw('email', 'Email', 'email'), raw('resume', 'Resume/CV', 'file')];
  const generate = vi.fn();
  const cleanScan: ApplicationScan = { fields: cleanFields, url: 'https://example.com/apply', title: 'Job', platform: 'standard', company: 'Example', role: 'Engineer', description: 'Existing JD', captures: [{ frameId: 0, text: 'Page text', fields: cleanFields }] };
  const result = await extractApplication(cleanScan, true, vi.fn(), generate);
  expect(generate).not.toHaveBeenCalled();
  expect(result.fields.map((item) => item.id)).toEqual(['frame-0-email', 'frame-0-resume']);
});
it('runs extraction on every captured application and partitions long text without dropping controls', async () => {
  const fields = Array.from({ length: 42 }, (_, index) => raw(`input-${index}`, `Question ${index}`));
  const scan: ApplicationScan = { fields, url: 'https://example.com/apply', title: 'Job', platform: 'standard', company: '', role: '', captures: [{ frameId: 0, text: 'x'.repeat(24000), fields }] };
  const generate = vi.fn(async (prompt: string) => { const data = JSON.parse(prompt.split('DATA:\n')[1]); expect(data.text.length).toBeLessThanOrEqual(10000); return { company: 'Example', role: 'Engineer', description: data.text, fields: data.candidates.map((candidate: any) => ({ sourceIds: [candidate.sourceId], label: candidate.label, required: false, description: '' })) }; });
  const result = await extractApplication(scan, true, vi.fn(), generate);
  expect(generate).toHaveBeenCalledTimes(3);
  expect(result.fields).toHaveLength(42);
  expect(result.fields[0].id).toBe('frame-0-input-0');
  expect(result.description?.replace(/\n/g, '').length).toBe(24000);
  expect(result.captures).toBeUndefined();
});
