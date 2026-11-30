import { expect, it, vi } from 'vitest';
vi.mock('../firebase', () => ({ getFirebaseAI: vi.fn(), getFirebaseServices: vi.fn(), firebaseAppCheckReady: true }));
import { extractApplication, normalizeExtraction } from '../applicationExtraction';
import type { ApplicationScan } from '../applicationPage';
const raw = (id: string, label: string, type = 'text') => ({ id, label, type, required: false, options: [], selector: `[data-applyai-field="${id}"]`, context: label });
it('requires complete reference coverage and rejects invented or reused controls', () => {
  const capture = { frameId: 0, text: 'Resume/CV Attach', fields: [raw('upload', 'Attach', 'file')] };
  const result = { company: '', role: '', description: '', fields: [{ sourceIds: ['upload'], label: 'Resume/CV', required: true, description: '' }] };
  expect(normalizeExtraction(capture, result)[0]).toMatchObject({ label: 'Resume/CV', type: 'file', sourceIds: ['upload'], required: true });
  expect(() => normalizeExtraction(capture, { ...result, fields: [] })).toThrow('missed');
  expect(() => normalizeExtraction(capture, { ...result, fields: [{ ...result.fields[0], sourceIds: ['invented'] }] })).toThrow('unknown');
  expect(() => normalizeExtraction(capture, { ...result, fields: [...result.fields, ...result.fields] })).toThrow('duplicate');
});
it('merges option controls while keeping the actual choices and input references', () => {
  const capture = { frameId: 2, text: 'Internship tracks', fields: [raw('ios', 'iOS', 'checkbox'), raw('android', 'Android', 'checkbox')] };
  expect(normalizeExtraction(capture, { company: '', role: '', description: '', fields: [{ sourceIds: ['ios', 'android'], label: 'What type of internship?', description: '', required: true }] })[0]).toMatchObject({ type: 'checkbox-group', options: ['iOS', 'Android'], sourceIds: ['ios', 'android'] });
});
it('separates incompatible AI groups without losing the JD, controls, or other extracted labels', async () => {
  const country = { ...raw('country', 'Country', 'select'), options: ['United States', 'Canada'], currentValue: 'United States' };
  const phone = { ...raw('phone', 'Phone', 'tel'), required: true };
  const fields = [country, phone, raw('first', 'First Name'), raw('last', 'Last Name'), raw('upload', 'Attach', 'file')];
  const scan: ApplicationScan = { fields, url: 'https://example.com/apply', title: 'Job', platform: 'standard', company: '', role: '', captures: [{ frameId: 0, text: 'Full JD', fields }] };
  const generate = vi.fn(async () => ({ company: 'Example', role: 'Engineer', description: 'Full JD', fields: [
    { sourceIds: ['country', 'phone'], label: 'Phone number', description: 'Combined phone', required: true },
    { sourceIds: ['first', 'last'], label: 'Full Name', description: '', required: true },
    { sourceIds: ['upload'], label: 'Resume/CV', description: '', required: true },
  ] }));
  const result = await extractApplication(scan, true, vi.fn(), generate);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(result.description).toBe('Full JD');
  expect(result.fields.map(({ label }) => label)).toEqual(['Country', 'Phone', 'First Name', 'Last Name', 'Resume/CV']);
  expect(result.fields[0]).toMatchObject({ id: 'frame-0-country', sourceIds: ['country'], options: country.options, currentValue: 'United States', required: false, selector: country.selector });
  expect(result.fields[1]).toMatchObject({ type: 'tel', sourceIds: ['phone'], required: true });
  expect(result.fields[2]).toMatchObject({ sourceIds: ['first'], required: false });
  expect(result.fields[4]).toMatchObject({ sourceIds: ['upload'], type: 'file', label: 'Resume/CV' });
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
