import { readFileSync } from 'node:fs';

import Ajv2020 from 'ajv/dist/2020.js';

const schemaUrl = new URL('../shared/resume-sections.schema.json', import.meta.url);
export const SCHEMA = JSON.parse(readFileSync(schemaUrl, 'utf8'));
export const SECTION_ORDER = SCHEMA.properties.sections.items.properties.section.enum;

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validateSchema = ajv.compile(SCHEMA);
const TEXT_FIELDS = [
  'section',
  'title',
  'subtitle',
  'location',
  'start_date',
  'end_date',
  'text',
];
const ALLOWED_FIELDS = {
  education: ['title', 'subtitle', 'location', 'start_date', 'end_date', 'text'],
  skills: ['title', 'text'],
  experience: ['title', 'subtitle', 'location', 'start_date', 'end_date', 'text', 'bullets'],
  projects: ['title', 'start_date', 'end_date', 'bullets', 'links'],
  achievements: ['title'],
};
const SECTION_FIELDS = [
  'title',
  'subtitle',
  'location',
  'start_date',
  'end_date',
  'text',
  'bullets',
  'links',
];

export class ResumeValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ResumeValidationError';
    this.status = 400;
  }
}

function schemaError(error) {
  const where = error.instancePath
    ? error.instancePath.slice(1).replaceAll('/', '.')
    : 'document';
  if (error.keyword === 'required') {
    return `${where}: missing field ${error.params.missingProperty}.`;
  }
  return `${where}: ${error.message}.`;
}

function cleanLinks(links, where) {
  return links.map((link) => {
    const label = link.label.trim();
    const url = link.url.trim();
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      parsed = null;
    }
    if (
      !label ||
      /\s/.test(url) ||
      !parsed ||
      !['http:', 'https:'].includes(parsed.protocol) ||
      !parsed.hostname
    ) {
      throw new ResumeValidationError(
        `${where}: links need a label and an http or https URL.`,
      );
    }
    return { label, url };
  });
}

function checkEntry(row, where) {
  const required = {
    education: ['title', 'subtitle'],
    skills: ['title', 'text'],
    experience: ['title', 'subtitle'],
    projects: ['title'],
    achievements: ['title'],
  }[row.section];
  const missing = required.filter((field) => !row[field]);
  if (missing.length) {
    throw new ResumeValidationError(
      `${where}: ${row.section} needs ${missing.join(', ')}.`,
    );
  }
  const allowed = new Set(ALLOWED_FIELDS[row.section]);
  const unused = SECTION_FIELDS.filter(
    (field) =>
      !allowed.has(field) &&
      (Array.isArray(row[field]) ? row[field].length > 0 : Boolean(row[field])),
  );
  if (unused.length) {
    throw new ResumeValidationError(
      `${where}: ${row.section} does not use ${unused.join(', ')}.`,
    );
  }
}

function normalizeRow(raw, index) {
  const where = `sections.${index}`;
  const row = Object.fromEntries(
    TEXT_FIELDS.map((key) => [key, raw[key].trim()]),
  );
  row.bullets = raw.bullets.map((bullet) => bullet.trim());
  if (row.bullets.some((bullet) => !bullet)) {
    throw new ResumeValidationError(`${where}: bullets cannot be empty.`);
  }
  row.links = cleanLinks(raw.links, where);
  if (row.section === 'skills') {
    row.title = row.title.replace(/:+$/, '').trim();
  }
  checkEntry(row, where);
  return row;
}

export function normalizeResumeDocument(payload) {
  if (!validateSchema(payload)) {
    throw new ResumeValidationError(schemaError(validateSchema.errors[0]));
  }
  const rows = payload.sections.map(normalizeRow);
  if (!rows.length) {
    throw new ResumeValidationError('sections: the resume has no section rows.');
  }
  const order = new Map(SECTION_ORDER.map((section, index) => [section, index]));
  return {
    sections: rows
      .map((row, index) => ({ row, index }))
      .sort(
        (left, right) =>
          order.get(left.row.section) - order.get(right.row.section) ||
          left.index - right.index,
      )
      .map(({ row }) => row),
  };
}
