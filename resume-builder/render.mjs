import { readFileSync } from 'node:fs';

import { dateRange, escapeLatex, escapeLatexUrl, joinMid } from './latex.mjs';
import { SECTION_ORDER, normalizeResumeDocument } from './schema.mjs';

const TEMPLATE = readFileSync(new URL('./template.tex', import.meta.url), 'utf8');
const PLACEHOLDER = '%%RESUME_SECTIONS%%';

export function renderBullets(bullets) {
  if (!bullets.length) return [];
  return [
    '\\begin{itemize}',
    ...bullets.map((bullet) => `\\item ${escapeLatex(bullet)}`),
    '\\end{itemize}',
  ];
}

export function renderEducation(rows) {
  const blocks = rows.map((row) => {
    const right = joinMid([
      escapeLatex(row.location),
      dateRange(escapeLatex(row.start_date), escapeLatex(row.end_date)),
    ]);
    const lines = [`\\entry{${escapeLatex(row.subtitle)}}{${right}}`];
    const degree = joinMid([escapeLatex(row.title), escapeLatex(row.text)]);
    if (degree) lines.push(degree);
    lines.push(...renderBullets(row.bullets));
    return lines.join('\n');
  });
  return `\\section*{Education}\n${blocks.join('\n\n')}`;
}

export function renderSkills(rows) {
  const lines = rows.map((row, index) => {
    const line = `\\textbf{${escapeLatex(row.title)}:} ${escapeLatex(row.text)}`;
    return index === rows.length - 1 ? line : `${line}\\\\`;
  });
  return `\\section*{Technical Skills}\n${lines.join('\n')}`;
}

export function renderExperience(rows) {
  const blocks = rows.map((row) => {
    const left = joinMid([escapeLatex(row.subtitle), escapeLatex(row.title)]);
    const right = joinMid([
      escapeLatex(row.location),
      dateRange(escapeLatex(row.start_date), escapeLatex(row.end_date)),
    ]);
    const lines = [`\\entry{${left}}{${right}}`];
    if (row.text) lines.push(escapeLatex(row.text));
    lines.push(...renderBullets(row.bullets));
    return lines.join('\n');
  });
  return `\\section*{Professional Experience}\n${blocks.join('\n\n')}`;
}

export function renderLinks(links) {
  return links.map(
    (link) => `\\href{${escapeLatexUrl(link.url)}}{${escapeLatex(link.label)}}`,
  );
}

export function renderProjects(rows) {
  const blocks = rows.map((row) => {
    const left = joinMid([escapeLatex(row.title), ...renderLinks(row.links)]);
    const right = joinMid([
      escapeLatex(row.location),
      dateRange(escapeLatex(row.start_date), escapeLatex(row.end_date)),
    ]);
    const lines = [`\\entry{${left}}{${right}}`];
    if (row.text) lines.push(escapeLatex(row.text));
    lines.push(...renderBullets(row.bullets));
    return lines.join('\n');
  });
  return `\\section*{Projects}\n${blocks.join('\n\n')}`;
}

export function renderAchievements(rows) {
  const line = rows.map((row) => escapeLatex(row.title)).join(' $\\mid$ ');
  return `\\section*{Achievements}\n${line}`;
}

const RENDERERS = {
  education: renderEducation,
  skills: renderSkills,
  experience: renderExperience,
  projects: renderProjects,
  achievements: renderAchievements,
};

export function renderSections(sections) {
  const blocks = [];
  for (const section of SECTION_ORDER) {
    const rows = sections.filter((row) => row.section === section);
    if (rows.length) blocks.push(RENDERERS[section](rows));
  }
  return blocks.join('\n\n');
}

export function renderLatex(payload, template = TEMPLATE) {
  const normalized = normalizeResumeDocument(payload);
  if (template.split(PLACEHOLDER).length !== 2) {
    throw new Error('The resume template needs one %%RESUME_SECTIONS%% placeholder.');
  }
  const sections = renderSections(normalized.sections);
  return template.replace(PLACEHOLDER, () => sections);
}
