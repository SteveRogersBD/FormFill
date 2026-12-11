import { expect, it } from 'vitest';
import { canPlan, countPriorInternships, fitsControl, savedPlan } from '../planner';
import { emptyProfile, workExperienceSchema } from '../profile';
import { emptyPreferences } from '../preferences';
import type { DetectedField } from '../fields';

const field: DetectedField = { id: 'contact', label: 'Contact number', type: 'tel', options: [], required: true, selector: 'input' };

it('matches the contact number against the saved phone and leaves unknown fields unresolved', () => {
  const fields = [field, { ...field, id: 'preferred', label: 'Preferred name', type: 'text' }];
  const entries = savedPlan({ fields, profile: { ...emptyProfile(), phone: '555-123-4567', fullName: 'Riley Example' }, preferences: emptyPreferences(), job: { company: '', role: '' }, allowCloud: true }, true);
  expect(entries[0].value).toBe('555-123-4567');
  expect(entries[1].value).toBe('');
});

it('checks browser constraints and exact offered values before filling', () => {
  const multi = { ...field, type: 'checkbox-group', options: ['iOS', 'Android'] };
  expect(fitsControl(multi, '["Android","iOS"]')).toBe('["iOS","Android"]');
  expect(fitsControl(multi, '["Web"]')).toBe('');
  expect(canPlan({ ...field, type: 'file' })).toBe(false);
});

it('counts internships separately from full-time work', () => {
  const profile = { ...emptyProfile(), workExperience: [
    workExperienceSchema.parse({ id: 'one', jobType: 'Internship', endDate: '2025-12' }),
    workExperienceSchema.parse({ id: 'two', jobType: 'Full-time', endDate: '2025-12' }),
  ] };
  expect(countPriorInternships(profile)).toBe(1);
});
