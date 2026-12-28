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
