import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ResumeBuildError,
  compilePdf,
  findCompiler,
  isTectonic,
} from '../compile.mjs';
import { renderLatex } from '../render.mjs';
import { SAMPLE } from './sample.mjs';

const compiler = await findCompiler();

test('recognizes tectonic and missing compiler paths', async () => {
  assert.equal(isTectonic('/usr/bin/tectonic'), true);
  assert.equal(isTectonic('pdflatex'), false);
  assert.equal(await findCompiler({ LATEX_BIN: 'missing-latex-binary' }), null);
  await assert.rejects(
    compilePdf('\\documentclass{article}', { compiler: 'missing-latex-binary' }),
    (error) => error instanceof ResumeBuildError && error.status === 503,
  );
});

test(
  'compiles the rendered sample resume to a PDF',
  { skip: compiler ? false : 'No LaTeX compiler is on PATH or LATEX_BIN.' },
  async () => {
    const pdf = await compilePdf(renderLatex(SAMPLE), {
      compiler,
      timeoutMs: 60000,
    });
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.ok(pdf.length > 2_000);
  },
);

test(
  'reports a LaTeX build failure with status 422',
  { skip: compiler ? false : 'No LaTeX compiler is on PATH or LATEX_BIN.' },
  async () => {
    await assert.rejects(
      compilePdf(
        '\\documentclass{article}\\begin{document}\\undefinedcommand\\end{document}',
        { compiler, timeoutMs: 60000 },
      ),
      (error) => error instanceof ResumeBuildError && error.status === 422,
    );
  },
);
