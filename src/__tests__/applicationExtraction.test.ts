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
