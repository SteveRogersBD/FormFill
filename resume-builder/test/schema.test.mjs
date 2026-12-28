import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  ResumeValidationError,
  SECTION_ORDER,
  normalizeResumeDocument,
} from '../schema.mjs';
import { SAMPLE } from './sample.mjs';

const CONTRACT_CASES = JSON.parse(
  readFileSync(new URL('../../shared/resume-contract-cases.json', import.meta.url), 'utf8'),
);

test('section order matches the shared schema', () => {
  assert.deepEqual(SECTION_ORDER, [
    'education',
    'skills',
    'experience',
    'projects',
    'achievements',
  ]);
});

test('normalizes whitespace, skill colons, and section order', () => {
  const payload = structuredClone(SAMPLE);
  payload.sections = [
    payload.sections[7],
    {
      ...payload.sections[1],
      title: '  Languages:  ',
      text: '  Python, SQL  ',
    },
    payload.sections[0],
  ];
  payload.sections[2].subtitle = '  Truman State University  ';
  const result = normalizeResumeDocument(payload);
  assert.deepEqual(
    result.sections.map((row) => row.section),
    ['education', 'skills', 'achievements'],
  );
  assert.equal(result.sections[1].title, 'Languages');
  assert.equal(result.sections[1].text, 'Python, SQL');
  assert.equal(result.sections[0].subtitle, 'Truman State University');
});

test('accepts the full sample with project links', () => {
  const result = normalizeResumeDocument(structuredClone(SAMPLE));
  assert.equal(result.sections.length, SAMPLE.sections.length);
  assert.equal(result.sections.at(-1).title, 'Champion, TruHacks 2024');
});

test('rejects missing schema fields and unknown sections', () => {
  const missing = structuredClone(SAMPLE);
  delete missing.sections[0].title;
  assert.throws(
    () => normalizeResumeDocument(missing),
    (error) =>
      error instanceof ResumeValidationError &&
      error.message.includes('missing field title'),
  );

  const unknown = structuredClone(SAMPLE);
  unknown.sections[0].section = 'summary';
  assert.throws(
    () => normalizeResumeDocument(unknown),
    ResumeValidationError,
  );
});

test('rejects bad links, empty bullets, and empty sections', () => {
  const badScheme = structuredClone(SAMPLE);
  badScheme.sections[5].links[0].url = 'javascript:alert(1)';
  assert.throws(
    () => normalizeResumeDocument(badScheme),
    /links need a label and an http or https URL/,
  );

  const whitespaceUrl = structuredClone(SAMPLE);
  whitespaceUrl.sections[5].links[0].url = 'https://example.com/a b';
  assert.throws(() => normalizeResumeDocument(whitespaceUrl), ResumeValidationError);

  const emptyBullet = structuredClone(SAMPLE);
  emptyBullet.sections[3].bullets.push('  ');
  assert.throws(
    () => normalizeResumeDocument(emptyBullet),
    /bullets cannot be empty/,
  );

  assert.throws(
    () => normalizeResumeDocument({ sections: [] }),
    /no section rows/,
  );
});

test('rejects missing section content required by the template', () => {
  const missingSchool = structuredClone(SAMPLE);
  missingSchool.sections[0].subtitle = '';
  assert.throws(
    () => normalizeResumeDocument(missingSchool),
    /education needs subtitle/,
  );
  const missingSkillsText = structuredClone(SAMPLE);
  missingSkillsText.sections[1].text = '';
  assert.throws(
    () => normalizeResumeDocument(missingSkillsText),
    /skills needs text/,
  );
});

test('accepts every shared contract valid case', () => {
  for (const { name, document } of CONTRACT_CASES.valid) {
    assert.doesNotThrow(() => normalizeResumeDocument(document), name);
  }
});

test('rejects every shared contract invalid case', () => {
  for (const { name, document } of CONTRACT_CASES.invalid) {
    assert.throws(() => normalizeResumeDocument(document), ResumeValidationError, name);
  }
});
