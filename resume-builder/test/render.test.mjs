import assert from 'node:assert/strict';
import test from 'node:test';

import {
  dateRange,
  escapeLatex,
  escapeLatexUrl,
  joinMid,
} from '../latex.mjs';
import { renderLatex } from '../render.mjs';
import { SAMPLE } from './sample.mjs';

test('escapes LaTeX special characters and common Unicode punctuation', () => {
  const source = 'R&D 40% C# a_b \\ {x} $5 ~ ^ | < > – — “q” … x→y';
  assert.equal(
    escapeLatex(source),
    'R\\&D 40\\% C\\# a\\_b \\textbackslash{} \\{x\\} \\$5 \\textasciitilde{} ' +
      '\\textasciicircum{} $\\mid$ \\textless{} \\textgreater{} -- --- ``q\'\' ' +
      '\\ldots{} x$\\rightarrow$y',
  );
});

test('escapes URLs and rejects non-http links', () => {
  assert.equal(
    escapeLatexUrl('https://example.com/a_b?x=1%20#top'),
    'https://example.com/a_b?x=1\\%20\\#top',
  );
  for (const value of ['javascript:alert(1)', 'ftp://example.com/a', 'not a url']) {
    assert.throws(() => escapeLatexUrl(value), /http or https/);
  }
});

test('joins columns and formats date ranges', () => {
  assert.equal(joinMid(['Remote', 'Jun 2025--Present']), 'Remote $\\mid$ Jun 2025--Present');
  assert.equal(joinMid(['', 'May 2027']), 'May 2027');
  assert.equal(dateRange('Jun 2025', 'Present'), 'Jun 2025--Present');
  assert.equal(dateRange('', 'May 2027'), 'May 2027');
});

test('renders the full resume into the fixed template', () => {
  const latex = renderLatex(SAMPLE);
  assert.match(latex, /\\textbf\{Aniruddha Biswas Atanu\}/);
  assert.ok(!latex.includes('%%RESUME_SECTIONS%%'));
  assert.ok(
    latex.indexOf('\\section*{Education}') <
      latex.indexOf('\\section*{Technical Skills}'),
  );
  assert.ok(
    latex.indexOf('\\section*{Technical Skills}') <
      latex.indexOf('\\section*{Professional Experience}'),
  );
  assert.ok(
    latex.indexOf('\\section*{Professional Experience}') <
      latex.indexOf('\\section*{Projects}'),
  );
  assert.ok(latex.indexOf('\\section*{Projects}') < latex.indexOf('\\section*{Achievements}'));

  assert.ok(
    latex.includes(
      '\\entry{Truman State University}{Kirksville, MO $\\mid$ May 2027}\n' +
        'Bachelor of Science in Computer Science $\\mid$ GPA: 4.00',
    ),
  );
  assert.ok(
    latex.includes(
      '\\textbf{Languages \\& Frontend:} Python, TypeScript, React, Next.js\\\\',
    ),
  );
  assert.ok(
    latex.includes(
      '\\textbf{Backend \\& Data:} FastAPI, Flask, PostgreSQL, Redis\n',
    ),
  );
  assert.ok(
    latex.includes(
      '\\entry{Souna $\\mid$ Co-Founder and Full-Stack Developer}{Remote $\\mid$ Jun 2025--Present}',
    ),
  );
  assert.ok(
    latex.includes('\\item Built a Python RAG pipeline that reduced manual query time by 40\\%.'),
  );
  assert.ok(
    latex.includes(
      '\\entry{Axon $\\mid$ \\href{https://github.com/SteveRogersBD/TruHack2026}{Code} ' +
        '$\\mid$ \\href{https://www.youtube.com/watch?v=bKub9OQKDFo}{Demo}}{Mar 2026--Present}',
    ),
  );
  assert.ok(
    latex.includes(
      'Third Prize, TigerHacks 2025 $\\mid$ Champion, TruHacks 2024',
    ),
  );
  assert.ok(latex.endsWith('\\end{document}\n'));
});

test('skips sections with no rows', () => {
  const onlyEducation = { sections: [SAMPLE.sections[0]] };
  const latex = renderLatex(onlyEducation);
  assert.ok(latex.includes('\\section*{Education}'));
  assert.ok(!latex.includes('\\section*{Technical Skills}'));
  assert.ok(!latex.includes('\\section*{Achievements}'));
});

test('requires exactly one template placeholder', () => {
  assert.throws(
    () => renderLatex(SAMPLE, 'no placeholder'),
    /needs one %%RESUME_SECTIONS%% placeholder/,
  );
});
