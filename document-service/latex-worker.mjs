import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const run = promisify(execFile);
const maxPdfBytes = 5 * 1024 * 1024;

export async function compile(source) {
  const directory = await mkdtemp('/tmp/resume-');
  try {
    await writeFile(join(directory, 'resume.tex'), source, 'utf8');
    await run('pdflatex', [
      '-no-shell-escape', '-no-mktex=tex', '-no-mktex=tfm', '-no-mktex=pk',
      '-interaction=nonstopmode', '-halt-on-error', '-file-line-error', 'resume.tex',
    ], {
      cwd: directory,
      env: { PATH: '/usr/bin:/bin', HOME: directory, TMPDIR: directory, openin_any: 'p', openout_any: 'p' },
      timeout: 10000,
      killSignal: 'SIGKILL',
      maxBuffer: 128 * 1024,
    });
    const output = join(directory, 'resume.pdf');
    const file = await stat(output);
    if (file.size > maxPdfBytes) throw new Error('The compiled PDF exceeds 5 MB.');
    return await readFile(output);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
